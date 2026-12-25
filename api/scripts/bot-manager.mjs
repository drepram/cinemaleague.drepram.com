import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { createClient } from "redis";
import { config } from "../src/config.mjs";
import { releaseBotSlot, reserveBotSlot } from "../src/bot-capacity.mjs";

const apiBase = process.env.BOT_API_BASE_URL ?? "http://127.0.0.1:4100";
const accuracy = Math.max(0, Math.min(1, Number(process.env.BOT_ACCURACY ?? 0.58)));
const pollMs = 900;
const maxConcurrentMatches = Math.max(1, Number(process.env.BOT_MAX_CONCURRENT_MATCHES ?? 10));
const activeMatchSlots = new Set();
const runningBotMatches = new Set();
const randomSparringDelay = () => 90_000 + Math.floor(Math.random() * 120_000);
let nextBotSparringAt = Date.now() + randomSparringDelay();
const pool = new Pool({ connectionString: config.databaseUrl });
const redis = createClient({ url: config.redisUrl });
let stopping = false;

await redis.connect();
process.on("SIGINT", () => { stopping = true; });
process.on("SIGTERM", () => { stopping = true; });

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logBotError(context, error) {
  if (error instanceof Error) {
    console.error(`${context}: ${error.stack ?? `${error.name}: ${error.message}`}`);
    if (error.cause) console.error("Caused by:", error.cause);
    return;
  }
  console.error(`${context}:`, error);
}

async function callApi(path, deviceId, { method = "GET", body, idempotencyKey } = {}) {
  const headers = { "X-Device-ID": deviceId };
  if (body) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const response = await fetch(`${apiBase}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!response.ok) throw new Error(`Bot API request failed with ${response.status}`);
  return response.json();
}

function correctAnswer(film, mode) {
  if (!film) return null;
  if (mode === "mainstream") return film.title;
  if (mode === "arthouse") return film.director;
  if (mode === "world") return film.country;
  if (mode === "cinephile") return `${Math.floor(film.year / 10) * 10}s`;
  return null;
}

/** The API serves the stale catalogue while the fresh one is missing, so bots read it too. */
async function loadFilms() {
  const cached = await redis.get("tmdb:catalog:v4") ?? await redis.get("tmdb:catalog:stale:v4");
  const catalog = JSON.parse(cached ?? "null");
  return new Map((catalog?.films ?? []).map((film) => [film.id, film]));
}

function shuffleBots(bots) {
  const shuffled = [...bots];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  return shuffled;
}

async function playMatch(matchId, bot, filmsById) {
  while (!stopping) {
    const state = await callApi(`/v1/matches/${matchId}`, bot.deviceId);
    if (state.status === "completed") return;
    if (!state.you.answered) {
      const roundIndex = state.roundIndex;
      const thinkTime = state.opponent?.answered
        ? 3200 + Math.floor(Math.random() * 4800)
        : 7000 + Math.floor(Math.random() * 4500);
      await sleep(thinkTime);
      const fresh = await callApi(`/v1/matches/${matchId}`, bot.deviceId);
      if (fresh.status !== "active" || fresh.roundIndex !== roundIndex || fresh.you.answered) continue;
      const film = filmsById.get(fresh.question.film.id);
      const answer = correctAnswer(film, fresh.question.mode ?? fresh.mode);
      const correctIndex = answer ? fresh.question.options.indexOf(answer) : -1;
      let optionIndex = Math.floor(Math.random() * fresh.question.options.length);
      if (correctIndex >= 0 && Math.random() < accuracy) {
        optionIndex = correctIndex;
      } else if (correctIndex >= 0 && optionIndex === correctIndex) {
        optionIndex = (optionIndex + 1) % fresh.question.options.length;
      }
      await callApi(`/v1/matches/${matchId}/answers`, bot.deviceId, {
        method: "POST",
        body: { roundIndex, optionIndex },
        idempotencyKey: randomUUID(),
      });
    } else {
      await sleep(350);
    }
  }
}

async function loadBots() {
  const result = await pool.query("SELECT country_code, player_id, device_id FROM bot_devices ORDER BY country_code");
  return result.rows.map((row) => ({ countryCode: row.country_code, playerId: row.player_id, deviceId: row.device_id }));
}

async function tryPairBot(mode, bots) {
  const slot = reserveBotSlot(activeMatchSlots, maxConcurrentMatches);
  if (!slot) return;
  let busyBotKey = null;
  let transferred = false;
  try {
  const queueKey = `matchmaking:queue:${mode}`;
  const botIds = new Set(bots.map((bot) => bot.playerId));
  for (const botId of botIds) await redis.zRem(queueKey, botId);
  const queued = await redis.zRange(queueKey, 0, 19);
  if (!queued.some((playerId) => !botIds.has(playerId))) return;
  for (const bot of shuffleBots(bots)) {
    const lockKey = `cinenations:bot:busy:${bot.playerId}`;
    const acquired = await redis.set(lockKey, "1", { NX: true, PX: 600000 });
    if (!acquired) continue;
    busyBotKey = lockKey;
    try {
      const result = await callApi("/v1/matches/queue", bot.deviceId, { method: "POST", body: { mode, countryCode: bot.countryCode } });
      if (result.status === "matched" && result.matchId) {
        console.log(`Bot ${bot.countryCode} joined a ${mode} match.`);
        const filmsById = await loadFilms();
        transferred = true;
        runningBotMatches.add(result.matchId);
        void playMatch(result.matchId, bot, filmsById)
          .catch((error) => logBotError(`Bot match error (${bot.countryCode})`, error))
          .finally(async () => {
            runningBotMatches.delete(result.matchId);
            releaseBotSlot(activeMatchSlots, slot);
            await redis.del(lockKey).catch(() => {});
          });
        return;
      }
      if (result.status === "queued") {
        await callApi(`/v1/matches/queue?mode=${mode}`, bot.deviceId, { method: "DELETE" });
      }
    } finally {
      if (!transferred) {
        await redis.del(lockKey);
        busyBotKey = null;
      }
    }
  }
  } finally {
    if (!transferred) {
      releaseBotSlot(activeMatchSlots, slot);
      if (busyBotKey) await redis.del(busyBotKey).catch(() => {});
    }
  }
}

async function tryStartBotSparring(bots) {
  const slot = reserveBotSlot(activeMatchSlots, maxConcurrentMatches);
  if (!slot) return false;
  const botIds = new Set(bots.map((bot) => bot.playerId));
  const heldLocks = [];
  let transferred = false;
  try {
    for (const mode of config.modes) {
      const queueKey = `matchmaking:queue:${mode}`;
      await redis.zRemRangeByScore(queueKey, 0, Date.now() - 120000);
      const queued = await redis.zRange(queueKey, 0, 19);
      if (queued.some((playerId) => !botIds.has(playerId))) return false;
    }
    for (const bot of shuffleBots(bots)) {
      const lockKey = `cinenations:bot:busy:${bot.playerId}`;
      if (await redis.set(lockKey, "1", { NX: true, PX: 600000 })) heldLocks.push({ bot, lockKey });
      if (heldLocks.length === 2) break;
    }
    if (heldLocks.length < 2) return false;
    const [botA, botB] = heldLocks.map(({ bot }) => bot);
    const mode = [...config.modes][Math.floor(Math.random() * config.modes.size)];
    let invite;
    try {
      invite = await callApi("/v1/friends", botA.deviceId, { method: "POST", body: { mode, countryCode: botA.countryCode } });
      const joined = await callApi(`/v1/friends/${invite.code}/join`, botB.deviceId, { method: "POST", body: { countryCode: botB.countryCode } });
      if (joined.status !== "matched" || !joined.matchId) throw new Error("Bot scrimmage invite did not create a match");
      console.log(`Bot scrimmage: ${botA.countryCode} vs ${botB.countryCode} (${mode}).`);
      const filmsById = await loadFilms();
      transferred = true;
      runningBotMatches.add(joined.matchId);
      void Promise.allSettled([playMatch(joined.matchId, botA, filmsById), playMatch(joined.matchId, botB, filmsById)])
        .then((results) => results.filter((result) => result.status === "rejected").forEach((result) => logBotError("Bot scrimmage error", result.reason)))
        .finally(async () => {
          runningBotMatches.delete(joined.matchId);
          releaseBotSlot(activeMatchSlots, slot);
          await Promise.all(heldLocks.map(({ lockKey }) => redis.del(lockKey).catch(() => {})));
        });
      return true;
    } catch (error) {
      if (invite?.code) await callApi(`/v1/friends/${invite.code}`, botA.deviceId, { method: "DELETE" }).catch(() => {});
      throw error;
    }
  } finally {
    if (!transferred) {
      releaseBotSlot(activeMatchSlots, slot);
      await Promise.all(heldLocks.map(({ lockKey }) => redis.del(lockKey).catch(() => {})));
    }
  }
}

async function resumeActiveBotMatches(bots) {
  if (!bots.length || activeMatchSlots.size >= maxConcurrentMatches) return;
  const botById = new Map(bots.map((bot) => [bot.playerId, bot]));
  const result = await pool.query(
    "SELECT id, player_a_id, player_b_id FROM matches WHERE status = 'active' AND (player_a_id = ANY($1::uuid[]) OR player_b_id = ANY($1::uuid[])) ORDER BY created_at",
    [[...botById.keys()]],
  );
  for (const match of result.rows) {
    if (runningBotMatches.has(match.id)) continue;
    const participants = [botById.get(match.player_a_id), botById.get(match.player_b_id)].filter(Boolean);
    if (!participants.length) continue;
    const slot = reserveBotSlot(activeMatchSlots, maxConcurrentMatches);
    if (!slot) return;
    const heldLocks = [];
    let transferred = false;
    try {
      for (const bot of participants) {
        const lockKey = `cinenations:bot:busy:${bot.playerId}`;
        if (!(await redis.set(lockKey, "1", { NX: true, PX: 600000 }))) break;
        heldLocks.push({ lockKey });
      }
      if (heldLocks.length !== participants.length) continue;
      const filmsById = await loadFilms();
      runningBotMatches.add(match.id);
      transferred = true;
      void Promise.allSettled(participants.map((bot) => playMatch(match.id, bot, filmsById)))
        .then((results) => results.filter((result) => result.status === "rejected").forEach((result) => logBotError("Resumed bot match error", result.reason)))
        .finally(async () => {
          runningBotMatches.delete(match.id);
          releaseBotSlot(activeMatchSlots, slot);
          await Promise.all(heldLocks.map(({ lockKey }) => redis.del(lockKey).catch(() => {})));
        });
    } finally {
      if (!transferred) {
        releaseBotSlot(activeMatchSlots, slot);
        await Promise.all(heldLocks.map(({ lockKey }) => redis.del(lockKey).catch(() => {})));
      }
    }
  }
}

try {
  while (!stopping) {
    const bots = await loadBots();
    if (bots.length) {
      await resumeActiveBotMatches(bots).catch((error) => logBotError("Bot resume error", error));
      for (const mode of config.modes) {
        await tryPairBot(mode, bots).catch((error) => logBotError(`Bot queue error (${mode})`, error));
        if (stopping) break;
      }
      if (!stopping && Date.now() >= nextBotSparringAt) {
        await tryStartBotSparring(bots).catch((error) => logBotError("Bot scrimmage queue error", error));
        nextBotSparringAt = Date.now() + randomSparringDelay();
      }
    }
    await sleep(pollMs);
  }
} finally {
  await redis.quit();
  await pool.end();
}
