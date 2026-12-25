import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { takeToken, releaseLock } from "./redis-ops.mjs";

const cacheKey = "tmdb:catalog:v4";
const staleKey = "tmdb:catalog:stale:v4";
const lockKey = "tmdb:catalog:lock:v4";
const letterboxdMap = JSON.parse(await readFile(new URL("../data/letterboxd-tmdb-map.json", import.meta.url), "utf8"));
const imdbCountryOrigins = JSON.parse(await readFile(new URL("../data/imdb-country-origin.json", import.meta.url), "utf8"));
const primaryCountryOverrides = new Map([
  // IMDb lists China first for both titles, but both are United States films.
  [325133, "United States"],
  [400617, "United States"],
  // TMDB lists Turkey first for this Norwegian-led co-production, so do not treat array order as its answer.
  [1124566, "Norway"],
]);

export function primaryCountryForMovie(movie) {
  return primaryCountryOverrides.get(movie.id) ?? imdbCountryOrigins[String(movie.id)] ?? movie.production_countries?.[0]?.name ?? "Unknown country";
}

export function applyPrimaryCountryOverrides(catalog) {
  if (!catalog?.films?.some((film) => primaryCountryOverrides.has(film.id) || imdbCountryOrigins[String(film.id)])) return catalog;
  return {
    ...catalog,
    films: catalog.films.map((film) => {
      const country = primaryCountryOverrides.get(film.id) ?? imdbCountryOrigins[String(film.id)];
      return country ? { ...film, country } : film;
    }),
  };
}

const popularityBands = [
  { tier: "super-popular", minVotes: 5000, maxVotes: 1_000_000, count: 25, pages: 8 },
  { tier: "quite-popular", minVotes: 500, maxVotes: 4999, count: 150, pages: 20 },
  { tier: "semi-popular", minVotes: 100, maxVotes: 499, count: 100, pages: 12 },
  { tier: "super-obscure", minVotes: 20, maxVotes: 99, count: 25, pages: 8 },
];

const languageNames = {
  en: "English", ko: "Korean", ja: "Japanese", hi: "Hindi", fr: "French", de: "German",
  it: "Italian", es: "Spanish", zh: "Chinese", pt: "Portuguese", ru: "Russian", th: "Thai",
  id: "Indonesian", sv: "Swedish", da: "Danish", fa: "Persian",
};

async function readCache(redis, key) {
  const value = await redis.get(key);
  return value ? JSON.parse(value) : null;
}

async function fetchTmdb(redis, config, path) {
  if (!config.readAccessToken && !config.tmdbKey) throw new Error("TMDB credentials are not configured");
  await takeToken(redis, "ratelimit:tmdb:global", { capacity: config.tmdbBurst, refillPerSecond: config.tmdbRatePerSecond });
  const url = new URL(`https://api.themoviedb.org/3${path}`);
  if (!config.readAccessToken && config.tmdbKey) url.searchParams.set("api_key", config.tmdbKey);
  const response = await fetch(url, {
    headers: config.readAccessToken ? { Authorization: `Bearer ${config.readAccessToken}`, Accept: "application/json" } : { Accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`TMDB responded with ${response.status}`);
  return response.json();
}

async function loadCatalog(redis, config) {
  const candidateGroups = await Promise.all(popularityBands.map(async (band) => {
    const discoveries = await Promise.all(Array.from({ length: band.pages }, (_, index) => {
      const page = index + 1;
      return fetchTmdb(redis, config, `/discover/movie?include_adult=false&include_video=false&language=en-US&page=${page}&primary_release_date.lte=2026-12-21&sort_by=vote_count.desc&vote_count.gte=${band.minVotes}&vote_count.lte=${band.maxVotes}&with_runtime.gte=60&with_runtime.lte=250`);
    }));
    return { band, candidates: [...new Map(discoveries.flatMap((page) => page.results).map((movie) => [movie.id, movie])).values()].filter((movie) => movie.backdrop_path) };
  }));
  const films = [];
  for (const { band, candidates } of candidateGroups) {
    const usable = [];
    for (let index = 0; index < candidates.length && usable.length < band.count; index += 10) {
      const batch = await Promise.all(candidates.slice(index, index + 10).map(async (movie) => {
        try {
          return await fetchTmdb(redis, config, `/movie/${movie.id}?append_to_response=credits,images&include_image_language=en,null`);
        } catch {
          return movie;
        }
      }));
      const knownTitles = new Set([...films, ...usable].map((film) => film.title.trim().toLocaleLowerCase("en")));
      for (const movie of batch) {
        const genres = movie.genres?.map((genre) => genre.id) ?? movie.genre_ids ?? [];
        if (genres.includes(10402) || genres.includes(10770)) continue;
        const voteCount = movie.vote_count ?? 0;
        if (voteCount < band.minVotes || voteCount > band.maxVotes) continue;
        const backdrop = (movie.images?.backdrops ?? [])
          .filter((image) => image.iso_639_1 === null && (image.aspect_ratio ?? 0) > 1.6)
          .sort((a, b) => (b.vote_count ?? 0) - (a.vote_count ?? 0))[0];
        if (!backdrop) continue;
        const year = Number(movie.release_date?.slice(0, 4));
        const film = {
          id: movie.id,
          title: movie.title,
          year: Number.isFinite(year) && year > 1800 ? year : 2000,
          director: movie.credits?.crew?.find((person) => person.job === "Director")?.name ?? "Unknown director",
          country: primaryCountryForMovie(movie),
          language: languageNames[movie.original_language ?? ""] ?? (movie.original_language?.toUpperCase() || "Unknown"),
          backdropPath: backdrop.file_path,
          voteAverage: movie.vote_average ?? 0,
          voteCount,
          popularityTier: band.tier,
          corePool: true,
          source: "tmdb",
        };
        const titleKey = film.title.trim().toLocaleLowerCase("en");
        if (knownTitles.has(titleKey)) continue;
        knownTitles.add(titleKey);
        usable.push(film);
      }
    }
    if (usable.length < band.count) throw new Error(`TMDB returned only ${usable.length}/${band.count} films for ${band.tier}`);
    films.push(...usable.slice(0, band.count));
  }

  if (films.length !== 300 || new Set(films.map((film) => film.id)).size !== 300) throw new Error("TMDB catalogue core pool must contain exactly 300 unique film frames");
  const filmsById = new Map(films.map((film) => [film.id, film]));
  const listDetails = new Map();
  for (let index = 0; index < letterboxdMap.length; index += 10) {
    const chunk = letterboxdMap.slice(index, index + 10).filter((entry) => !filmsById.has(entry.tmdbId));
    const batch = await Promise.all(chunk.map(async (entry) => {
      try {
        return { entry, movie: await fetchTmdb(redis, config, `/movie/${entry.tmdbId}?append_to_response=credits,images&include_image_language=en,null`) };
      } catch {
        return { entry, movie: null };
      }
    }));
    for (const item of batch) if (item.movie) listDetails.set(item.entry.tmdbId, item.movie);
  }
  for (const entry of letterboxdMap) {
    const existing = filmsById.get(entry.tmdbId);
    if (existing) {
      existing.letterboxdRank = entry.rank;
      continue;
    }
    const movie = listDetails.get(entry.tmdbId);
    if (!movie) throw new Error(`TMDB detail missing for Letterboxd #${entry.rank}: ${entry.title}`);
    const voteCount = movie.vote_count ?? 0;
    const backdrop = (movie.images?.backdrops ?? [])
      .filter((image) => image.iso_639_1 === null && (image.aspect_ratio ?? 0) > 1.6)
      .sort((a, b) => (b.vote_count ?? 0) - (a.vote_count ?? 0))[0];
    const backdropPath = backdrop?.file_path ?? movie.backdrop_path ?? movie.poster_path;
    if (!backdropPath) throw new Error(`TMDB image missing for Letterboxd #${entry.rank}: ${entry.title}`);
    const year = Number(movie.release_date?.slice(0, 4));
    filmsById.set(movie.id, {
      id: movie.id,
      title: movie.title,
      year: Number.isFinite(year) && year > 1800 ? year : entry.year,
      director: movie.credits?.crew?.find((person) => person.job === "Director")?.name ?? "Unknown director",
      country: primaryCountryForMovie(movie),
      language: languageNames[movie.original_language ?? ""] ?? (movie.original_language?.toUpperCase() || "Unknown"),
      backdropPath,
      voteAverage: movie.vote_average ?? 0,
      voteCount,
      popularityTier: popularityBands.find((band) => voteCount >= band.minVotes && voteCount <= band.maxVotes)?.tier ?? "super-obscure",
      corePool: false,
      letterboxdRank: entry.rank,
      source: "tmdb",
    });
  }
  const combined = [...filmsById.values()];
  if (combined.filter((film) => film.corePool).length !== 300 || combined.filter((film) => film.letterboxdRank !== undefined).length !== 500 || new Set(combined.map((film) => film.id)).size !== combined.length) {
    throw new Error("TMDB catalogue must contain the 300-film core and all 500 unique Letterboxd films");
  }
  return { source: "tmdb", generatedAt: new Date().toISOString(), films: combined };
}

async function refreshCatalog(redis, config, token) {
  try {
    const catalog = applyPrimaryCountryOverrides(await loadCatalog(redis, config));
    await redis.set(cacheKey, JSON.stringify(catalog), { EX: config.catalogTtlSeconds });
    await redis.set(staleKey, JSON.stringify(catalog), { EX: config.catalogStaleSeconds });
    return catalog;
  } finally {
    await releaseLock(redis, lockKey, token).catch(() => {});
  }
}

export async function getFilmCatalog(redis, config) {
  const fresh = await readCache(redis, cacheKey);
  if (fresh) return applyPrimaryCountryOverrides(fresh);
  const stale = await readCache(redis, staleKey);
  const token = randomUUID();
  const acquired = await redis.set(lockKey, token, { NX: true, PX: 600000 });
  if (stale) {
    // Players get the older catalogue at once; the refresh carries on without them.
    if (acquired) refreshCatalog(redis, config, token).catch((error) => console.error("Catalogue refresh failed:", error));
    return { ...applyPrimaryCountryOverrides(stale), stale: true };
  }
  if (acquired) return refreshCatalog(redis, config, token);
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const refreshed = await readCache(redis, cacheKey);
    if (refreshed) return applyPrimaryCountryOverrides(refreshed);
  }
  throw new Error("TMDB catalogue is warming; retry shortly");
}
