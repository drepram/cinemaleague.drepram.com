// Public, read-only player and country statistics. The response shapes are defined in
// src/lib/stats-types.ts. Nothing here writes to PostgreSQL or creates players.
//
// GET /v1/players/:playerId/streaks (all time, every category, completed rated matches only):
//   day:     { current, best, playedToday, days: [{ day, matches }], resetsAt }
//   wins:    { current, best }  consecutive wins in completion order
//   answers: { current, best }  consecutive correct answers in revealed rounds, across matches
// Days are UTC and count only matches the player did not forfeit. Everything that depends on
// today's date is worked out after the cache is read, so it cannot lag behind midnight.
import { createHash } from "node:crypto";
import { config } from "./config.mjs";
import { countryFromIsoCode, countryRefFromName } from "./countries.mjs";
import { expectedScore } from "./elo.mjs";
import { MIN_LEADERBOARD_GAMES } from "./rating-policy.mjs";

const MODES = [...config.modes];
const RANGE_DAYS = { "7d": 7, "30d": 30, "90d": 90, all: null };
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MAX_MATCH_SEARCH = 40;
const MAX_MATCH_PAGE = 2000;
// How far down a country's player lists go; the page shows them ten at a time.
const MAX_LISTED_PLAYERS = 100;
const MAX_HISTORY_POINTS = 500;
// The most matches one page adds up, newest first. Loading every match of a busy country would
// exhaust the API's memory limit.
export const MAX_AGGREGATED_MATCHES = 50_000;
const START_RATING = { player: 1200, country: 1500 };
const STREAK_DAYS_SHOWN = 14;
const DAY_MS = 86_400_000;
export const STATS_CACHE_SECONDS = 20;

const QUESTION_TYPES = { mainstream: "Name That Film", arthouse: "Who Directed It?", world: "Where's It From?", cinephile: "When Was It Made?" };

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---------------------------------------------------------------------------
// Public names

const handleAdjectives = [
  "Silver", "Golden", "Velvet", "Midnight", "Crimson", "Amber", "Scarlet", "Emerald",
  "Sapphire", "Copper", "Ivory", "Neon", "Vintage", "Classic", "Silent", "Electric",
  "Lunar", "Solar", "Starlit", "Moonlit", "Sunset", "Twilight", "Gilded", "Glowing",
  "Radiant", "Brilliant", "Grand", "Royal", "Cosmic", "Retro", "Cheerful", "Curious",
  "Daring", "Gentle", "Lucky", "Merry", "Nimble", "Quiet", "Swift", "Witty",
  "Dapper", "Jolly", "Bright", "Clever", "Mellow", "Noble", "Plucky", "Sunny",
];
const handleNouns = [
  "Projector", "Reel", "Marquee", "Spotlight", "Clapper", "Director", "Camera", "Lens",
  "Screen", "Ticket", "Matinee", "Premiere", "Sequel", "Montage", "Script", "Scene",
  "Balcony", "Curtain", "Popcorn", "Usher", "Critic", "Cameo", "Close-Up", "Long-Take",
  "Backlot", "Soundstage", "Storyboard", "Trailer", "Overture", "Intermission", "Feature", "Short",
  "Newsreel", "Filmstrip", "Aperture", "Shutter", "Dolly", "Boom", "Gaffer", "Grip",
  "Editor", "Composer", "Extra", "Ensemble", "Auteur", "Cinephile", "Drive-In", "Nickelodeon",
];

export function playerHandle(playerId) {
  const digest = createHash("sha256").update(`handle:${String(playerId).toLowerCase()}`).digest();
  const adjective = handleAdjectives[digest.readUInt32BE(0) % handleAdjectives.length];
  const noun = handleNouns[digest.readUInt32BE(4) % handleNouns.length];
  return `${adjective} ${noun} ${1000 + (digest.readUInt32BE(8) % 9000)}`;
}

export function playerRef(id, countryName, username) {
  return { id, handle: username || playerHandle(id), country: countryRefFromName(countryName) };
}

// ---------------------------------------------------------------------------
// Input validation

function fail(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function readUuid(value, code) {
  if (typeof value !== "string" || !uuidPattern.test(value)) throw fail(400, code, "Send a valid UUID.");
  return value.toLowerCase();
}

function readFilters(query = {}) {
  const mode = query.mode ?? "all";
  if (mode !== "all" && !config.modes.has(mode)) throw fail(400, "invalid_mode", "Choose a supported trivia mode.");
  const range = query.range ?? "all";
  if (typeof range !== "string" || !Object.hasOwn(RANGE_DAYS, range)) throw fail(400, "invalid_range", "Range must be 7d, 30d, 90d, or all.");
  return { mode, range };
}

export function readCountry(value) {
  if (typeof value !== "string" || !/^[a-z]{2}$/i.test(value)) throw fail(400, "invalid_country", "Send a two-letter ISO country code.");
  const name = countryFromIsoCode(value);
  if (!name) throw fail(404, "country_not_found", "Country not found.");
  return name;
}

function readPage(query = {}) {
  let limit = DEFAULT_PAGE_SIZE;
  if (query.limit !== undefined) {
    if (typeof query.limit !== "string" || !/^\d{1,9}$/.test(query.limit) || Number(query.limit) < 1) throw fail(400, "invalid_limit", "Limit must be a positive whole number.");
    limit = Math.min(MAX_PAGE_SIZE, Number(query.limit));
  }
  let number = 1;
  if (query.page !== undefined) {
    number = typeof query.page === "string" && /^\d{1,9}$/.test(query.page) ? Number(query.page) : 0;
    if (number < 1 || number > MAX_MATCH_PAGE) throw fail(400, "invalid_page", `Page must be a whole number from 1 to ${MAX_MATCH_PAGE}.`);
  }
  let opponent = null;
  if (query.opponent !== undefined) {
    opponent = typeof query.opponent === "string" && /^[a-z]{2}$/i.test(query.opponent) ? countryFromIsoCode(query.opponent) : null;
    if (!opponent) throw fail(400, "invalid_opponent", "Opponent must be a two-letter ISO country code.");
  }
  const choice = (name, allowed, fallback = null) => {
    const value = query[name];
    if (value === undefined || value === "") return fallback;
    if (!allowed.includes(value)) throw fail(400, `invalid_${name}`, `${name} must be one of: ${allowed.join(", ")}.`);
    return value;
  };
  const search = query.q ?? "";
  if (typeof search !== "string" || search.trim().length > MAX_MATCH_SEARCH) throw fail(400, "invalid_search", `Search with at most ${MAX_MATCH_SEARCH} characters.`);
  return {
    limit, number, opponent,
    search: search.trim().toLowerCase(),
    result: choice("result", ["win", "draw", "loss"]),
    type: choice("type", ["ranked", "unrated"]),
    forfeit: choice("forfeit", ["any"]),
    sort: choice("sort", ["newest", "oldest"], "newest"),
  };
}

// ---------------------------------------------------------------------------
// SQL building blocks. Every value is a bound parameter; only fixed text is interpolated.

function parameters() {
  const values = [];
  return { values, add: (value) => `$${values.push(value)}` };
}

function filterClauses(params, { mode, range }) {
  const clauses = [];
  if (mode !== "all") clauses.push(`m.mode = ${params.add(mode)}`);
  if (RANGE_DAYS[range] !== null) clauses.push(`m.completed_at >= now() - make_interval(days => ${params.add(RANGE_DAYS[range])}::int)`);
  return clauses;
}

export const playerSubject = (ref) => ({ scope: "player", ref, sideA: `m.player_a_id = ${ref}::uuid`, sideB: `m.player_b_id = ${ref}::uuid`, extra: [] });
const countrySubject = (ref) => ({ scope: "country", ref, sideA: `m.country_a = ${ref}::text`, sideB: `m.country_b = ${ref}::text`, extra: ["m.rated", "m.country_a <> m.country_b"] });

const completed = ["m.status = 'completed'", "m.completed_at IS NOT NULL"];

// Rounds whose answers were revealed. A forfeit leaves the current round unrevealed
// unless it happened during the reveal pause.
const resolvedRounds = `CASE WHEN m.forfeit_player_id IS NULL THEN jsonb_array_length(m.questions)
  ELSE LEAST(m.current_round + (m.reveal_until IS NOT NULL)::int, jsonb_array_length(m.questions)) END`;

const matchColumns = `m.id, m.mode, m.rated, m.completed_at, m.current_round, m.forfeit_player_id,
  m.player_a_id, m.player_b_id, m.country_a, m.country_b, m.score_a, m.score_b, m.correct_a, m.correct_b`;

/** Adds names, memberships, current countries and rating changes to a set of subject matches. */
function detailSql(baseSql, subject) {
  const selfId = "(CASE WHEN m.is_a THEN m.player_a_id ELSE m.player_b_id END)::text";
  const opponentId = "(CASE WHEN m.is_a THEN m.player_b_id ELSE m.player_a_id END)::text";
  const events = subject.scope === "player"
    ? `LEFT JOIN rating_events se ON se.match_id = m.id AND se.scope = 'player' AND se.subject_id = ${selfId}
       LEFT JOIN rating_events oe ON oe.match_id = m.id AND oe.scope = 'player' AND oe.subject_id = ${opponentId}`
    : `LEFT JOIN rating_events se ON se.match_id = m.id AND se.scope = 'country' AND se.subject_id = ${subject.ref}::text
       LEFT JOIN rating_events oe ON false`;
  return `SELECT m.*, pa.username AS name_a, pb.username AS name_b, pa.country_code AS current_country_a, pb.country_code AS current_country_b,
      EXISTS (SELECT 1 FROM google_identities g WHERE g.player_id = pa.id) AS member_a,
      EXISTS (SELECT 1 FROM google_identities g WHERE g.player_id = pb.id) AS member_b,
      se.delta, se.before_rating, se.after_rating, oe.before_rating AS opponent_before
    FROM (${baseSql}) m
    JOIN players pa ON pa.id = m.player_a_id
    JOIN players pb ON pb.id = m.player_b_id
    ${events}`;
}

/** Orients a match row around the subject of the page. */
function perspective(row) {
  const a = row.is_a;
  const selfId = a ? row.player_a_id : row.player_b_id;
  const opponentId = a ? row.player_b_id : row.player_a_id;
  const score = a ? row.score_a : row.score_b;
  const opponentScore = a ? row.score_b : row.score_a;
  const forfeit = row.forfeit_player_id === selfId ? "self" : row.forfeit_player_id === opponentId ? "opponent" : null;
  // A forfeit decides the result whatever the score says.
  const result = forfeit === "self" ? "loss" : forfeit === "opponent" ? "win" : score > opponentScore ? "win" : score < opponentScore ? "loss" : "draw";
  return {
    id: row.id,
    mode: row.mode,
    rated: row.rated,
    at: new Date(row.completed_at).toISOString(),
    currentRound: row.current_round,
    result,
    forfeit,
    selfId,
    opponentId,
    selfName: a ? row.name_a : row.name_b,
    opponentName: a ? row.name_b : row.name_a,
    opponentGuest: (a ? row.member_b : row.member_a) !== true,
    selfCountry: a ? row.country_a : row.country_b,
    opponentCountry: a ? row.country_b : row.country_a,
    selfCurrentCountry: a ? row.current_country_a : row.current_country_b,
    score,
    opponentScore,
    correct: a ? row.correct_a : row.correct_b,
    opponentCorrect: a ? row.correct_b : row.correct_a,
    delta: row.delta ?? null,
    before: row.before_rating ?? null,
    after: row.after_rating ?? null,
    opponentBefore: row.opponent_before ?? null,
    earlyScore: Number((a ? row.early_a : row.early_b) ?? 0),
    earlyOpponentScore: Number((a ? row.early_b : row.early_a) ?? 0),
  };
}

/** The opponent of a match, and whether they are a guest, who is described by country instead of by name. */
const opponentRef = (match) => ({ ...playerRef(match.opponentId, match.opponentCountry, match.opponentName), guest: match.opponentGuest });

function matchSummary(match) {
  return {
    id: match.id,
    completedAt: match.at,
    mode: match.mode,
    rated: match.rated,
    result: match.result,
    forfeit: match.forfeit,
    player: playerRef(match.selfId, match.selfCountry, match.selfName),
    opponent: playerRef(match.opponentId, match.opponentCountry, match.opponentName),
    score: { player: match.score, opponent: match.opponentScore },
    correct: { player: match.correct, opponent: match.opponentCorrect },
    ratingDelta: match.delta,
  };
}

/** Every filtered match of a subject, oldest first. */
export async function loadMatches(db, makeSubject, subjectValue, filters, limit = MAX_AGGREGATED_MATCHES) {
  const params = parameters();
  const subject = makeSubject(params.add(subjectValue));
  const where = [...completed, ...subject.extra, `(${subject.sideA} OR ${subject.sideB})`, ...filterClauses(params, filters)];
  const base = `SELECT ${matchColumns}, (${subject.sideA}) AS is_a FROM matches m WHERE ${where.join(" AND ")}
    ORDER BY m.completed_at DESC, m.id DESC LIMIT ${params.add(limit)}`;
  const sql = `SELECT d.*, early.early_a, early.early_b FROM (${detailSql(base, subject)}) d
    LEFT JOIN LATERAL (
      SELECT sum(points) FILTER (WHERE player_id = d.player_a_id) AS early_a, sum(points) FILTER (WHERE player_id = d.player_b_id) AS early_b
      FROM match_answers WHERE match_id = d.id AND round_index < 2
    ) early ON d.current_round >= 2
    ORDER BY d.completed_at, d.id`;
  return (await db.query(sql, params.values)).rows.map(perspective);
}

/** Ids of the people a search names, on either side. Unnamed players are found by their generated handle. */
async function searchPlayers(db, makeSubject, subjectValue, search) {
  const params = parameters();
  const subject = makeSubject(params.add(subjectValue));
  const where = [...completed, ...subject.extra].join(" AND ");
  const rows = (await db.query(`SELECT p.id::text AS id, p.username FROM players p WHERE p.id IN (
      SELECT m.player_a_id FROM matches m WHERE ${where} AND (${subject.sideA} OR ${subject.sideB})
      UNION SELECT m.player_b_id FROM matches m WHERE ${where} AND (${subject.sideA} OR ${subject.sideB}))`, params.values)).rows;
  return rows.filter((row) => (row.username ?? playerHandle(row.id)).toLowerCase().includes(search)).map((row) => row.id);
}

async function loadPage(db, makeSubject, subjectValue, filters, page) {
  const { limit, number, opponent, search, result, type, forfeit, sort } = page;
  const found = search ? await searchPlayers(db, makeSubject, subjectValue, search) : [];
  const oldest = sort === "oldest";

  /** The WHERE clauses for the matches where the subject is on one side. */
  const branches = (params, subject = makeSubject(params.add(subjectValue))) => {
    const shared = [...completed, ...subject.extra, ...filterClauses(params, filters)];
    if (type) shared.push(type === "ranked" ? "m.rated" : "NOT m.rated");
    if (forfeit) shared.push("m.forfeit_player_id IS NOT NULL");
    const opponentRef = opponent ? params.add(opponent) : null;
    const textRef = search ? params.add(search) : null;
    const foundRef = search ? params.add(found) : null;
    return (isA) => {
      const [mine, theirs] = isA ? ["a", "b"] : ["b", "a"];
      const where = [isA ? subject.sideA : subject.sideB, ...shared];
      if (!isA) where.push(`NOT (${subject.sideA})`);
      if (opponentRef) where.push(`m.country_${theirs} = ${opponentRef}::text`);
      // A forfeit decides the result whatever the score says.
      if (result === "draw") where.push("m.forfeit_player_id IS NULL AND m.score_a = m.score_b");
      else if (result) {
        const [winner, loser] = result === "win" ? [mine, theirs] : [theirs, mine];
        where.push(`(m.forfeit_player_id = m.player_${loser}_id OR (m.forfeit_player_id IS NULL AND m.score_${winner} > m.score_${loser}))`);
      }
      // The opponent's name or country, this country's player, or a film asked about in a round that was revealed.
      if (textRef) {
        const names = subject.scope === "country" ? `m.player_a_id = ANY(${foundRef}::uuid[]) OR m.player_b_id = ANY(${foundRef}::uuid[])` : `m.player_${theirs}_id = ANY(${foundRef}::uuid[])`;
        where.push(`(${names} OR strpos(lower(m.country_${theirs}), ${textRef}) > 0 OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(m.questions) WITH ORDINALITY q(value, ord)
          WHERE q.ord <= ${resolvedRounds} AND strpos(lower(q.value->'film'->>'title'), ${textRef}) > 0))`);
      }
      return where.join(" AND ");
    };
  };

  const counting = parameters();
  const counted = branches(counting);
  const count = (isA) => `(SELECT count(*) FROM matches m WHERE ${counted(isA)})`;
  const total = Number((await db.query(`SELECT ${count(true)} + ${count(false)} AS total`, counting.values)).rows[0].total);

  const params = parameters();
  const subject = makeSubject(params.add(subjectValue));
  const where = branches(params, subject);
  const offset = (number - 1) * limit;
  // Each side supplies everything up to the end of the page, then the merged list is cut to it.
  const reach = params.add(offset + limit);
  const size = params.add(limit);
  const skip = params.add(offset);
  const order = (alias) => `ORDER BY ${alias}.completed_at ${oldest ? "ASC" : "DESC"}, ${alias}.id ${oldest ? "ASC" : "DESC"}`;
  // One ordered, limited branch per side lets each use its own index.
  const branch = (isA) => `(SELECT ${matchColumns}, ${isA} AS is_a FROM matches m WHERE ${where(isA)} ${order("m")} LIMIT ${reach})`;
  const base = `SELECT * FROM (${branch(true)} UNION ALL ${branch(false)}) u ${order("u")} LIMIT ${size} OFFSET ${skip}`;
  const rows = (await db.query(`SELECT d.* FROM (${detailSql(base, subject)}) d ${order("d")}`, params.values)).rows;
  return { matches: rows.map((row) => matchSummary(perspective(row))), total, page: number, pageSize: limit };
}

const roundColumns = `COALESCE(q.value->>'mode', m.mode) AS qtype,
  CASE WHEN q.value->'film'->>'year' ~ '^[0-9]{4}$' THEN (((q.value->'film'->>'year')::int / 10) * 10)::text END AS decade,
  q.value->'film'->>'country' AS film_country,
  q.ord::int AS round_no,
  COALESCE(a.option_index, -1) AS option_index,
  COALESCE(a.is_correct, false) AS correct,
  CASE WHEN a.is_correct THEN GREATEST(0, LEAST(15000, 15000 - (a.points - 100) * 150)) END AS ms`;

/** One query for totals and every accuracy breakdown, so they always agree. */
async function loadAccuracy(db, makeSubject, subjectValue, filters) {
  const params = parameters();
  const subject = makeSubject(params.add(subjectValue));
  const where = [...completed, "m.rated", ...subject.extra, `(${subject.sideA} OR ${subject.sideB})`, ...filterClauses(params, filters)];
  const sql = `WITH r AS (
      SELECT m.id AS match_id, m.completed_at, ${roundColumns}
      FROM (SELECT m.*, CASE WHEN ${subject.sideA} THEN m.player_a_id ELSE m.player_b_id END AS self_id FROM matches m WHERE ${where.join(" AND ")}) m
      CROSS JOIN LATERAL jsonb_array_elements(m.questions) WITH ORDINALITY q(value, ord)
      LEFT JOIN match_answers a ON a.match_id = m.id AND a.round_index = q.ord - 1 AND a.player_id = m.self_id
      WHERE q.ord <= ${resolvedRounds}
    )
    SELECT GROUPING(qtype, decade, film_country, round_no)::int AS grouping, qtype, decade, film_country, round_no,
      count(*)::int AS answered,
      count(*) FILTER (WHERE correct)::int AS correct,
      count(*) FILTER (WHERE option_index = -1)::int AS timeouts,
      avg(ms)::float8 AS avg_ms,
      (percentile_cont(0.5) WITHIN GROUP (ORDER BY ms))::float8 AS median_ms,
      min(ms)::int AS fastest_ms,
      (array_agg(match_id ORDER BY ms, completed_at) FILTER (WHERE ms IS NOT NULL))[1] AS fastest_match
    FROM r
    GROUP BY GROUPING SETS ((qtype), (decade), (film_country), (round_no), ())`;
  const rows = (await db.query(sql, params.values)).rows;
  // GROUPING() sets a bit for each column that is not part of the row's grouping set.
  const pick = (grouping) => rows.filter((row) => row.grouping === grouping);
  return { byQuestionType: pick(7), byDecade: pick(11), byFilmCountry: pick(13), byRound: pick(14), total: pick(15)[0] };
}

const roundedOrNull = (value) => (value === null || value === undefined ? null : Math.round(Number(value)));

function accuracy(row, key, label) {
  return { key, label, answered: row.answered, correct: row.correct, timeouts: row.timeouts, avgCorrectMs: roundedOrNull(row.avg_ms) };
}

function questionTypeAccuracy(rows) {
  const byKey = new Map(rows.map((row) => [row.qtype, row]));
  return Object.entries(QUESTION_TYPES).flatMap(([key, label]) => (byKey.has(key) ? [accuracy(byKey.get(key), key, label)] : []));
}

// ---------------------------------------------------------------------------
// Aggregation

function record(matches) {
  const counts = { matches: matches.length, wins: 0, draws: 0, losses: 0 };
  for (const match of matches) counts[match.result === "win" ? "wins" : match.result === "draw" ? "draws" : "losses"] += 1;
  return counts;
}

/** Expects matches oldest first. */
export function streaks(matches) {
  let bestWin = 0;
  let bestUnbeaten = 0;
  let winRun = 0;
  let unbeatenRun = 0;
  let current = null;
  for (const { result } of matches) {
    winRun = result === "win" ? winRun + 1 : 0;
    unbeatenRun = result === "loss" ? 0 : unbeatenRun + 1;
    bestWin = Math.max(bestWin, winRun);
    bestUnbeaten = Math.max(bestUnbeaten, unbeatenRun);
    current = current?.result === result ? { result, length: current.length + 1 } : { result, length: 1 };
  }
  return { current, bestWin, bestUnbeaten };
}

/** The run that is still going after the last item, and the longest run. */
function runLengths(hits) {
  let current = 0;
  let best = 0;
  for (const hit of hits) {
    current = hit ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return { current, best };
}

/** The date-independent part of a player's streaks. Expects matches oldest first. */
function streakHistory(matches) {
  const days = new Map();
  for (const { at, forfeit } of matches) {
    if (forfeit === "self") continue;
    const day = at.slice(0, 10);
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  return {
    days: [...days],
    wins: runLengths(matches.map((match) => match.result === "win")),
    answers: runLengths(matches.flatMap((match) => match.answers)),
  };
}

/** Day streak as of `now`. `entries` are [UTC day, matches] pairs, oldest first. */
function dayStreak(entries, now) {
  const dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / DAY_MS;
  const today = Math.floor(now.getTime() / DAY_MS);
  const dayName = (number) => new Date(number * DAY_MS).toISOString().slice(0, 10);
  let run = 0;
  let best = 0;
  let last = null;
  for (const [day] of entries) {
    const number = dayNumber(day);
    run = last === number - 1 ? run + 1 : 1;
    best = Math.max(best, run);
    last = number;
  }
  const counts = new Map(entries);
  return {
    // A run that ended yesterday is still alive until today is over.
    current: last !== null && last >= today - 1 ? run : 0,
    best,
    playedToday: counts.has(dayName(today)),
    days: Array.from({ length: STREAK_DAYS_SHOWN }, (_, index) => {
      const day = dayName(today - STREAK_DAYS_SHOWN + 1 + index);
      return { day, matches: counts.get(day) ?? 0 };
    }),
    resetsAt: new Date((today + 1) * DAY_MS).toISOString(),
  };
}

/** Keeps each UTC day's last point, then thins evenly if that is still too many. */
export function downsample(points, limit = MAX_HISTORY_POINTS) {
  if (points.length <= limit) return points;
  const daily = [...new Map(points.map((point) => [point.at.slice(0, 10), point])).values()];
  if (daily.length <= limit) return daily;
  return Array.from({ length: limit }, (_, index) => daily[Math.round((index * (daily.length - 1)) / (limit - 1))]);
}

function ratingHistory(matches, mode, modeSummaries) {
  const rated = matches.filter((match) => match.mode === mode && match.after !== null);
  const points = rated.map((match) => ({ at: match.at, rating: match.after, delta: match.delta, matchId: match.id, opponent: opponentRef(match), result: match.result }));
  const start = rated[0]?.before ?? modeSummaries.find((summary) => summary.mode === mode).rating;
  let peak = null;
  let low = null;
  for (const { rating, at } of points) {
    if (!peak || rating > peak.rating) peak = { rating, at };
    if (!low || rating < low.rating) low = { rating, at };
  }
  return { mode, start, points: downsample(points), peak, low };
}

/** With every category selected, the chart draws one line for each category played in range. */
function ratingHistories(matches, filters, modeSummaries) {
  if (filters.mode !== "all") return [];
  return MODES.map((mode) => ratingHistory(matches, mode, modeSummaries)).filter((history) => history.points.length);
}

function headToHead(matches, { distinctPlayers = false } = {}) {
  const byOpponent = new Map();
  for (const match of matches) {
    let group = byOpponent.get(match.opponentCountry);
    if (!group) byOpponent.set(match.opponentCountry, (group = []));
    group.push(match);
  }
  const sum = (group, key) => group.reduce((total, match) => total + (match[key] ?? 0), 0);
  return [...byOpponent]
    .map(([country, group]) => ({
      ...record(group),
      opponent: countryRefFromName(country),
      pointsFor: sum(group, "score"),
      pointsAgainst: sum(group, "opponentScore"),
      correctFor: sum(group, "correct"),
      correctAgainst: sum(group, "opponentCorrect"),
      netRating: sum(group, "delta"),
      lastPlayedAt: group.at(-1).at,
      ...(distinctPlayers ? { distinctPlayers: new Set(group.map((match) => match.selfId)).size } : {}),
    }))
    .sort((a, b) => b.matches - a.matches || b.lastPlayedAt.localeCompare(a.lastPlayedAt) || a.opponent.name.localeCompare(b.opponent.name));
}

function totals(matches, total) {
  return {
    pointsFor: matches.reduce((sum, match) => sum + match.score, 0),
    pointsAgainst: matches.reduce((sum, match) => sum + match.opponentScore, 0),
    correct: total.correct,
    rounds: total.answered,
    timeouts: total.timeouts,
    avgCorrectMs: roundedOrNull(total.avg_ms),
    medianCorrectMs: roundedOrNull(total.median_ms),
    fastestCorrectMs: roundedOrNull(total.fastest_ms),
  };
}

function highlights(matches, total) {
  const entry = (kind, value, match) => ({ kind, value, matchId: match?.id ?? null, opponent: match ? opponentRef(match) : null, at: match?.at ?? null });
  // Matches arrive oldest first, so ties go to the most recent one.
  const best = (candidates, value) => candidates.reduce((top, match) => (!top || value(match) >= value(top) ? match : top), null);
  const result = [];
  const win = best(matches.filter((match) => match.result === "win" && match.opponentBefore !== null), (match) => match.opponentBefore);
  if (win) result.push(entry("best-win", win.opponentBefore, win));
  const margin = best(matches.filter((match) => match.result === "win" && match.score > match.opponentScore), (match) => match.score - match.opponentScore);
  if (margin) result.push(entry("biggest-margin", margin.score - margin.opponentScore, margin));
  const fastest = matches.find((match) => match.id === total.fastest_match);
  if (fastest) result.push(entry("fastest-answer", total.fastest_ms, fastest));
  const perfect = matches.filter((match) => match.correct === 5);
  if (perfect.length) result.push(entry("perfect-matches", perfect.length, perfect.at(-1)));
  const gain = best(matches.filter((match) => match.delta > 0), (match) => match.delta);
  if (gain) result.push(entry("biggest-gain", gain.delta, gain));
  return result;
}

function versusExpected(matches) {
  const known = matches.filter((match) => match.before !== null && match.opponentBefore !== null);
  const actual = known.reduce((sum, match) => sum + (match.result === "win" ? 1 : match.result === "draw" ? 0.5 : 0), 0);
  const expected = known.reduce((sum, match) => sum + expectedScore(match.before, match.opponentBefore), 0);
  return { matches: known.length, actual, expected: Math.round(expected * 100) / 100 };
}

// ---------------------------------------------------------------------------
// Current ratings and ranks. Ties are ordered like the Redis leaderboard (ZREVRANGE: member descending).

function modeSummaries(scope, rows, changes, ranked) {
  const byMode = new Map(rows.map((row) => [row.mode, row]));
  const change = new Map(changes.map((row) => [row.mode, Number(row.change)]));
  const count = new Map(ranked.map((row) => [row.mode, row.count]));
  return MODES.map((mode) => {
    const row = byMode.get(mode);
    return {
      mode,
      rating: row?.rating ?? START_RATING[scope],
      games: row?.games ?? 0,
      wins: row?.wins ?? 0,
      draws: row?.draws ?? 0,
      losses: row?.losses ?? 0,
      change30d: change.get(mode) ?? 0,
      rank: row && row.above !== null ? row.above + 1 : null,
      rankedCount: count.get(mode) ?? 0,
    };
  });
}

async function loadRatingChanges(db, scope, subjectId) {
  return (await db.query(
    `SELECT e.mode, sum(e.delta)::int AS change FROM rating_events e JOIN matches m ON m.id = e.match_id
     WHERE e.scope = $1 AND e.subject_id = $2 AND m.status = 'completed' AND m.completed_at >= now() - interval '30 days'
     GROUP BY e.mode`,
    [scope, subjectId],
  )).rows;
}

async function loadPlayerModes(db, player) {
  const ratings = await db.query(
    `SELECT r.mode, r.rating, r.games, r.wins, r.draws, r.losses,
       CASE WHEN r.games >= $2 AND NOT $3::boolean THEN (
         SELECT count(*)::int FROM player_ratings o JOIN players op ON op.id = o.player_id
         WHERE o.mode = r.mode AND o.games >= $2 AND NOT op.is_bot AND EXISTS (SELECT 1 FROM google_identities g WHERE g.player_id = op.id) AND (o.rating, o.player_id) > (r.rating, r.player_id)
       ) END AS above
     FROM player_ratings r WHERE r.player_id = $1`,
    [player.id, MIN_LEADERBOARD_GAMES, player.signed_in !== true],
  );
  const changes = await loadRatingChanges(db, "player", player.id);
  const ranked = await db.query(
    "SELECT r.mode, count(*)::int AS count FROM player_ratings r JOIN players p ON p.id = r.player_id WHERE r.games >= $1 AND NOT p.is_bot AND EXISTS (SELECT 1 FROM google_identities g WHERE g.player_id = p.id) GROUP BY r.mode",
    [MIN_LEADERBOARD_GAMES],
  );
  return modeSummaries("player", ratings.rows, changes, ranked.rows);
}

async function loadCountryModes(db, name) {
  const ratings = await db.query(
    `SELECT r.mode, r.rating, r.games, r.wins, r.draws, r.losses,
       CASE WHEN r.games >= 1 THEN (
         SELECT count(*)::int FROM country_ratings o
         WHERE o.mode = r.mode AND o.games >= 1 AND (o.rating > r.rating OR (o.rating = r.rating AND o.country_code COLLATE "C" > r.country_code COLLATE "C"))
       ) END AS above
     FROM country_ratings r WHERE r.country_code = $1`,
    [name],
  );
  const changes = await loadRatingChanges(db, "country", name);
  const ranked = await db.query("SELECT mode, count(*)::int AS count FROM country_ratings WHERE games >= 1 GROUP BY mode");
  return modeSummaries("country", ratings.rows, changes, ranked.rows);
}

// ---------------------------------------------------------------------------
// Rank history

const RANGE_DAY_COUNT = { "7d": 7, "30d": 30, "90d": 90 };

/** Each ranked subject's rating at the end of every UTC day it played one category, oldest day first. */
async function loadStandings(db, scope, mode) {
  // Only signed-in people are ranked among players, as on the leaderboard.
  const eligible = scope === "player"
    ? "AND EXISTS (SELECT 1 FROM players p JOIN google_identities g ON g.player_id = p.id WHERE p.id::text = e.subject_id AND NOT p.is_bot)"
    : "";
  return (await db.query(
    `SELECT id, day, rating, games::int AS games FROM (
       SELECT DISTINCT ON (subject_id, day) subject_id AS id, to_char(day, 'YYYY-MM-DD') AS day, after_rating AS rating, games
       FROM (
         SELECT e.subject_id, (m.completed_at AT TIME ZONE 'UTC')::date AS day, e.after_rating, m.completed_at, m.id AS match_id,
           count(*) OVER (PARTITION BY e.subject_id ORDER BY m.completed_at, m.id) AS games
         FROM rating_events e JOIN matches m ON m.id = e.match_id
         WHERE e.scope = $1 AND e.mode = $2 ${eligible}
       ) played
       ORDER BY subject_id, day, completed_at DESC, match_id DESC
     ) daily ORDER BY day`,
    [scope, mode],
  )).rows;
}

/**
 * Where one subject stood at the end of each day since it was first ranked. Others playing moves it too,
 * so there is a point for days it did not play. Ties are broken as on the leaderboard.
 */
export function rankTimeline(rows, id, minGames, today) {
  if (!rows.some((row) => row.id === id && row.games >= minGames)) return [];
  const standings = new Map();
  const points = [];
  let next = 0;
  for (let time = Date.parse(rows[0].day); time <= Date.parse(today); time += 86_400_000) {
    const day = new Date(time).toISOString().slice(0, 10);
    for (; next < rows.length && rows[next].day <= day; next += 1) {
      if (rows[next].games >= minGames) standings.set(rows[next].id, rows[next].rating);
    }
    const own = standings.get(id);
    if (own === undefined) continue;
    let above = 0;
    for (const [other, rating] of standings) if (rating > own || (rating === own && other > id)) above += 1;
    points.push({ at: `${day}T00:00:00.000Z`, rank: above + 1, of: standings.size });
  }
  return points;
}

/** Read before the response's own snapshot, so one request never holds two pool connections. */
async function standingsFor(pool, redis, scope, filters) {
  const result = [];
  for (const mode of filters.mode === "all" ? MODES : [filters.mode]) {
    result.push({ mode, rows: await cached(pool, redis, `stats:v1:standings:${scope}:${mode}`, () => readSnapshot(pool, (db) => loadStandings(db, scope, mode))) });
  }
  return result;
}

function rankHistory(standings, id, minGames, range) {
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  const from = RANGE_DAY_COUNT[range] ? new Date(now - RANGE_DAY_COUNT[range] * 86_400_000).toISOString().slice(0, 10) : "";
  return standings.flatMap(({ mode, rows }) => {
    const points = downsample(rankTimeline(rows, id, minGames, today).filter((point) => point.at.slice(0, 10) >= from));
    return points.length ? [{ mode, points }] : [];
  });
}

// ---------------------------------------------------------------------------
// Database access and caching

// Statistics share the connection pool with live matches, so only a few may read at once.
export const STATS_CONCURRENCY = 3;
export const STATS_QUEUE_LIMIT = 50;
const gates = new WeakMap();
const busy = () => fail(503, "stats_busy", "Statistics are busy. Try again shortly.");

/** Runs work in one of the pool's statistics slots. Never call it from inside itself. */
async function withSlot(pool, work) {
  let gate = gates.get(pool);
  if (!gate) gates.set(pool, (gate = { active: 0, waiting: [] }));
  if (gate.active < STATS_CONCURRENCY) gate.active += 1;
  else if (gate.waiting.length >= STATS_QUEUE_LIMIT) throw busy();
  else await new Promise((resolve) => gate.waiting.push(resolve));
  try {
    return await work();
  } finally {
    // A waiter inherits the slot, so the active count only drops when nobody is queued.
    const next = gate.waiting.shift();
    if (next) next();
    else gate.active -= 1;
  }
}

/** Runs all reads of one response against the same snapshot, with a time limit per statement. */
export function readSnapshot(pool, work) {
  return withSlot(pool, async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
      await client.query("SET LOCAL statement_timeout = '8s'");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      // 57014: cancelled by the statement timeout.
      throw error.code === "57014" ? busy() : error;
    } finally {
      client.release();
    }
  });
}

const inFlight = new WeakMap();

/** Short Redis cache. Concurrent misses in this process share one computation. */
async function cached(pool, redis, key, compute) {
  const hit = await redis.get(key).catch(() => null);
  if (hit) return JSON.parse(hit);
  let pending = inFlight.get(pool);
  if (!pending) inFlight.set(pool, (pending = new Map()));
  if (!pending.has(key)) {
    pending.set(key, (async () => {
      const value = await compute();
      await redis.set(key, JSON.stringify(value), { EX: STATS_CACHE_SECONDS }).catch(() => {});
      return value;
    })().finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

async function requirePlayer(db, playerId) {
  const player = (await db.query(`SELECT id, country_code, created_at, username,
       EXISTS (SELECT 1 FROM google_identities g WHERE g.player_id = players.id) AS signed_in
     FROM players WHERE id = $1`, [playerId])).rows[0];
  if (!player) throw fail(404, "player_not_found", "Player not found.");
  return player;
}

// ---------------------------------------------------------------------------
// Routes

export async function getPlayerStats(pool, redis, { playerId, query }) {
  const id = readUuid(playerId, "invalid_player_id");
  const filters = readFilters(query);
  return cached(pool, redis, `stats:v1:player:${id}:${filters.mode}:${filters.range}`, async () => {
    const standings = await standingsFor(pool, redis, "player", filters);
    return readSnapshot(pool, async (db) => {
    const player = await requirePlayer(db, id);
    const modes = await loadPlayerModes(db, player);
    const all = await loadMatches(db, playerSubject, id, filters);
    const matches = all.filter((match) => match.rated);
    const rounds = await loadAccuracy(db, playerSubject, id, filters);

    const activityParams = parameters();
    const subject = playerSubject(activityParams.add(id));
    const activityWhere = [...completed, "m.rated", `(${subject.sideA} OR ${subject.sideB})`, ...filterClauses(activityParams, { mode: filters.mode, range: "all" })];
    const activity = await db.query(
      `SELECT to_char(m.completed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date, count(*)::int AS matches FROM matches m
       WHERE ${activityWhere.join(" AND ")} AND m.completed_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') - interval '364 days') AT TIME ZONE 'UTC'
       GROUP BY 1 ORDER BY 1`,
      activityParams.values,
    );

    return {
      player: { ...playerRef(player.id, player.country_code, player.username), signedIn: player.signed_in === true, joinedAt: new Date(player.created_at).toISOString() },
      filters,
      modes,
      record: {
        ...record(matches),
        forfeitsGiven: matches.filter((match) => match.forfeit === "self").length,
        forfeitsReceived: matches.filter((match) => match.forfeit === "opponent").length,
        unratedMatches: all.length - matches.length,
      },
      totals: totals(matches, rounds.total),
      streaks: streaks(matches),
      history: filters.mode === "all" ? null : ratingHistory(matches, filters.mode, modes),
      histories: ratingHistories(matches, filters, modes),
      headToHead: headToHead(matches),
      byQuestionType: questionTypeAccuracy(rounds.byQuestionType),
      byDecade: rounds.byDecade.filter((row) => row.decade).sort((a, b) => a.decade.localeCompare(b.decade)).map((row) => accuracy(row, row.decade, `${row.decade}s`)),
      byFilmCountry: rounds.byFilmCountry
        .filter((row) => row.film_country && row.film_country !== "Unknown country")
        .sort((a, b) => b.answered - a.answered || a.film_country.localeCompare(b.film_country))
        .slice(0, 8)
        .map((row) => accuracy(row, row.film_country, row.film_country)),
      byRound: rounds.byRound.sort((a, b) => a.round_no - b.round_no).map((row) => accuracy(row, String(row.round_no), `Round ${row.round_no}`)),
      comebacks: record(matches.filter((match) => match.currentRound >= 2 && match.earlyScore < match.earlyOpponentScore)),
      versusExpected: versusExpected(matches),
      highlights: highlights(matches, rounds.total),
      activity: activity.rows,
      rankHistory: rankHistory(standings, id, MIN_LEADERBOARD_GAMES, filters.range),
    };
    });
  });
}

/** Every completed rated match of a player, oldest first, with whether each revealed round was answered correctly. */
async function loadStreakMatches(db, playerId) {
  const params = parameters();
  const subject = playerSubject(params.add(playerId));
  const where = [...completed, "m.rated"].join(" AND ");
  // The limit keeps the newest matches. They are still returned oldest first.
  const limit = params.add(MAX_AGGREGATED_MATCHES);
  // One branch per side lets each use its own index.
  const sql = `SELECT u.*, ARRAY(
      SELECT COALESCE(a.is_correct, false) FROM generate_series(1, u.resolved) n
      LEFT JOIN match_answers a ON a.match_id = u.id AND a.round_index = n - 1 AND a.player_id = ${subject.ref}::uuid
      ORDER BY n
    ) AS answers
    FROM (SELECT * FROM (
      SELECT ${matchColumns}, ${resolvedRounds} AS resolved, true AS is_a FROM matches m WHERE ${subject.sideA} AND ${where}
      UNION ALL
      SELECT ${matchColumns}, ${resolvedRounds} AS resolved, false AS is_a FROM matches m WHERE ${subject.sideB} AND NOT (${subject.sideA}) AND ${where}
    ) played ORDER BY completed_at DESC, id DESC LIMIT ${limit}) u
    ORDER BY u.completed_at, u.id`;
  return (await db.query(sql, params.values)).rows.map((row) => ({ ...perspective(row), answers: row.answers }));
}

export async function getPlayerStreaks(pool, redis, { playerId }, clock = () => new Date()) {
  const id = readUuid(playerId, "invalid_player_id");
  const history = await cached(pool, redis, `stats:v1:streaks:${id}`, () => readSnapshot(pool, async (db) => {
    await requirePlayer(db, id);
    return streakHistory(await loadStreakMatches(db, id));
  }));
  return { day: dayStreak(history.days, clock()), wins: history.wins, answers: history.answers };
}

export async function getPlayerMatches(pool, { playerId, query }) {
  const id = readUuid(playerId, "invalid_player_id");
  const filters = readFilters(query);
  const page = readPage(query);
  return withSlot(pool, async () => {
    await requirePlayer(pool, id);
    return loadPage(pool, playerSubject, id, filters, page);
  });
}

export async function getPlayerMatch(pool, { playerId, matchId }) {
  const id = readUuid(playerId, "invalid_player_id");
  const match = readUuid(matchId, "invalid_match_id");
  return withSlot(pool, () => loadMatchDetail(pool, id, match));
}

async function loadMatchDetail(pool, id, match) {
  const params = parameters();
  const subject = playerSubject(params.add(id));
  // Only completed matches the player was in; anything else is indistinguishable from a missing one.
  const base = `SELECT ${matchColumns}, m.questions, ${resolvedRounds} AS resolved, (${subject.sideA}) AS is_a FROM matches m
    WHERE m.id = ${params.add(match)}::uuid AND ${completed.join(" AND ")} AND (${subject.sideA} OR ${subject.sideB})`;
  const row = (await pool.query(detailSql(base, subject), params.values)).rows[0];
  if (!row) throw fail(404, "match_not_found", "Match not found.");
  const view = perspective(row);
  const answers = (await pool.query("SELECT round_index, player_id, option_index, is_correct, points FROM match_answers WHERE match_id = $1", [match])).rows;
  const answerFor = (index, playerId) => {
    const answer = answers.find((item) => item.round_index === index && item.player_id === playerId);
    return { optionIndex: answer?.option_index ?? -1, correct: answer?.is_correct ?? false, points: answer?.points ?? 0 };
  };
  const rounds = row.questions.slice(0, row.resolved).map((question, index) => ({
    index,
    mode: question.mode ?? row.mode,
    prompt: question.prompt,
    filmTitle: question.film.title,
    filmYear: question.film.year,
    backdropPath: question.film.backdropPath ?? null,
    options: question.options,
    answerIndex: Number.isInteger(question.answerIndex) ? question.answerIndex : question.options.indexOf(question.answer),
    player: answerFor(index, view.selfId),
    opponent: answerFor(index, view.opponentId),
  }));
  return { match: matchSummary(view), rounds };
}

/** Accuracy of every player in cross-country ranked matches, the baseline for a country's figures. */
function globalQuestionTypes(pool, redis, filters) {
  return cached(pool, redis, `stats:v1:global-question-types:${filters.mode}:${filters.range}`, () => readSnapshot(pool, async (db) => {
    const params = parameters();
    const where = [...completed, "m.rated", "m.country_a <> m.country_b", ...filterClauses(params, filters)];
    const result = await db.query(
      `SELECT COALESCE(q.value->>'mode', m.mode) AS qtype, count(*)::int AS answered, count(*) FILTER (WHERE a.is_correct)::int AS correct
       FROM matches m
       CROSS JOIN LATERAL jsonb_array_elements(m.questions) WITH ORDINALITY q(value, ord)
       CROSS JOIN LATERAL (VALUES (m.player_a_id), (m.player_b_id)) s(player_id)
       LEFT JOIN match_answers a ON a.match_id = m.id AND a.round_index = q.ord - 1 AND a.player_id = s.player_id
       WHERE ${where.join(" AND ")} AND q.ord <= ${resolvedRounds}
       GROUP BY 1`,
      params.values,
    );
    return result.rows;
  }));
}

async function loadTopPlayers(db, name, mode) {
  const result = await db.query(
    `SELECT r.player_id, r.rating, r.games, r.wins, r.draws, r.losses, p.country_code, p.username
     FROM player_ratings r JOIN players p ON p.id = r.player_id
     WHERE p.country_code = $1 AND r.mode = $2 AND r.games >= $3 AND NOT p.is_bot
       AND EXISTS (SELECT 1 FROM google_identities g WHERE g.player_id = p.id)
     ORDER BY r.rating DESC, r.player_id DESC LIMIT ${MAX_LISTED_PLAYERS}`,
    [name, mode, MIN_LEADERBOARD_GAMES],
  );
  return result.rows.map((row, index) => ({ rank: index + 1, player: playerRef(row.player_id, row.country_code, row.username), rating: row.rating, matches: row.games, wins: row.wins, draws: row.draws, losses: row.losses }));
}

/** The best ranked player of each category, in the order the categories are offered. */
async function loadCategoryLeaders(db, name) {
  const leaders = [];
  for (const mode of MODES) {
    const [first] = await loadTopPlayers(db, name, mode);
    if (first) leaders.push({ ...first, mode });
  }
  return leaders;
}

/**
 * The matches that may name their player on a ranking: signed-in humans with enough games in that category,
 * which is the rule of the public player leaderboard.
 */
async function rankableMatches(db, matches) {
  const result = await db.query(
    `SELECT r.player_id::text AS id, r.mode FROM player_ratings r JOIN players p ON p.id = r.player_id
     WHERE r.player_id = ANY($1::uuid[]) AND r.games >= $2 AND NOT p.is_bot
       AND EXISTS (SELECT 1 FROM google_identities g WHERE g.player_id = p.id)`,
    [[...new Set(matches.map((match) => match.selfId))], MIN_LEADERBOARD_GAMES],
  );
  const allowed = new Set(result.rows.map((row) => `${row.id}:${row.mode}`));
  return matches.filter((match) => allowed.has(`${match.selfId}:${match.mode}`));
}

function contributors(matches) {
  const byPlayer = new Map();
  for (const match of matches) {
    let entry = byPlayer.get(match.selfId);
    if (!entry) byPlayer.set(match.selfId, (entry = { id: match.selfId, name: match.selfName, country: match.selfCurrentCountry, matches: 0, wins: 0, netRating: 0 }));
    entry.matches += 1;
    entry.wins += Number(match.result === "win");
    entry.netRating += match.delta ?? 0;
  }
  return [...byPlayer.values()]
    .sort((a, b) => b.netRating - a.netRating || b.wins - a.wins || a.id.localeCompare(b.id))
    .slice(0, MAX_LISTED_PLAYERS)
    .map((entry) => ({ player: playerRef(entry.id, entry.country, entry.name), matches: entry.matches, wins: entry.wins, netRating: entry.netRating }));
}

export async function getCountryStats(pool, redis, { code, query }) {
  const name = readCountry(code);
  const filters = readFilters(query);
  const country = countryRefFromName(name);
  return cached(pool, redis, `stats:v1:country:${country.code}:${filters.mode}:${filters.range}`, async () => {
    // Fetched before the snapshot so one request never holds two pool connections.
    const global = new Map((await globalQuestionTypes(pool, redis, filters)).map((row) => [row.qtype, row]));
    const standings = await standingsFor(pool, redis, "country", filters);
    return readSnapshot(pool, async (db) => {
      const modes = await loadCountryModes(db, name);
      const matches = await loadMatches(db, countrySubject, name, filters);
      const rounds = await loadAccuracy(db, countrySubject, name, filters);
      const summary = totals(matches, rounds.total);
      return {
        country,
        filters,
        modes,
        record: {
          ...record(matches),
          pointsFor: summary.pointsFor,
          pointsAgainst: summary.pointsAgainst,
          activePlayers: new Set(matches.map((match) => match.selfId)).size,
        },
        totals: summary,
        streaks: streaks(matches),
        form: matches.slice(-10).reverse().map((match) => match.result),
        history: filters.mode === "all" ? null : ratingHistory(matches, filters.mode, modes),
        histories: ratingHistories(matches, filters, modes),
        headToHead: headToHead(matches, { distinctPlayers: true }),
        topPlayers: filters.mode === "all"
          ? { mode: "all", players: [], leaders: await loadCategoryLeaders(db, name) }
          : { mode: filters.mode, players: await loadTopPlayers(db, name, filters.mode), leaders: [] },
        contributors: contributors(await rankableMatches(db, matches)),
        rankHistory: rankHistory(standings, name, 1, filters.range),
        byQuestionType: questionTypeAccuracy(rounds.byQuestionType).map((item) => ({
          ...item,
          // The baseline is cached separately, so never let it lag behind the country's own sample.
          globalAnswered: Math.max(global.get(item.key)?.answered ?? 0, item.answered),
          globalCorrect: Math.max(global.get(item.key)?.correct ?? 0, item.correct),
        })),
      };
    });
  });
}

export async function getCountryMatches(pool, { code, query }) {
  const name = readCountry(code);
  const filters = readFilters(query);
  const page = readPage(query);
  return withSlot(pool, () => loadPage(pool, countrySubject, name, filters, page));
}
