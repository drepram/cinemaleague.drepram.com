import Fastify from "fastify";
import cors from "@fastify/cors";
import { Pool } from "pg";
import { createClient } from "redis";
import { OAuth2Client } from "google-auth-library";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { config } from "./config.mjs";
import { getFilmCatalog } from "./catalog.mjs";
import { calculateElo, matchResult } from "./elo.mjs";
import { answerPoints, createQuestions, timeoutAnswerKey } from "./game.mjs";
import { chooseOpponent, removePlayerFromQueues } from "./matchmaking.mjs";
import { getLeaderboard, updateLeaderboardIndexes } from "./leaderboard.mjs";
import { releaseLock, tryTakeToken } from "./redis-ops.mjs";
import { createMatchAtomically, lockPlayers } from "./match-creation.mjs";
import { rematchModesMatch, voteRematchMode } from "./rematch-policy.mjs";
import { getPlayerRatings } from "./player-ratings.mjs";
import { getAccount, getPlayerBoard, setUsername } from "./accounts.mjs";
import { countryFromRequestIp, countryNames, countryRefFromName } from "./countries.mjs";
import { canonicalDomain, canonicalRedirectForRequest } from "./domain-routing.mjs";
import { clientAddress } from "./client-address.mjs";
import { getCountryMatches, getCountryStats, getPlayerMatch, getPlayerMatches, getPlayerStats, getPlayerStreaks, playerHandle, playerRef, readCountry, readSnapshot } from "./stats.mjs";
import { clearGoogleSessionCookie, googleProfileFromPayload, googleSessionCookie, googleSessionCookieName, googleSessionTtlSeconds, readCookie } from "./google-auth.mjs";

const app = Fastify({ logger: true, trustProxy: true, bodyLimit: 24 * 1024 });
const pool = new Pool({ connectionString: config.databaseUrl, max: Number(process.env.PG_POOL_SIZE ?? 10), idleTimeoutMillis: 30000 });
const redis = createClient({ url: config.redisUrl });
const modes = [...config.modes];
const deviceIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const schema = await readFile(fileURLToPath(new URL("../db/schema.sql", import.meta.url)), "utf8");
await redis.connect();
await pool.query(schema);

redis.on("error", (error) => app.log.error({ type: error?.name ?? "RedisError" }, "Redis connection error"));
pool.on("error", (error) => app.log.error({ type: error?.name ?? "PostgresError" }, "PostgreSQL pool error"));

await app.register(cors, {
  origin: config.origins,
  allowedHeaders: ["Content-Type", "X-Device-ID", "Idempotency-Key"],
  methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
});

app.addHook("onRequest", async (request, reply) => {
  const redirectLocation = canonicalRedirectForRequest(request.headers.host, request.url);
  if (redirectLocation) return reply.code(308).header("Location", redirectLocation).send();
  if (request.url === "/health") return;
  try {
    let limit;
    if (request.routeOptions?.config?.publicStats) {
      // Public reads are limited per address: a device ID is free to rotate.
      limit = await tryTakeToken(redis, `rate:stats:${clientAddress(request)}`, { capacity: 60, refillPerSecond: 2 });
    } else {
      const deviceId = request.headers["x-device-id"];
      const identity = typeof deviceId === "string" ? createHash("sha256").update(deviceId).digest("hex") : request.ip;
      limit = await tryTakeToken(redis, `rate:api:${identity}`, { capacity: 90, refillPerSecond: 3 });
    }
    if (!limit.allowed) {
      return reply.header("Retry-After", String(Math.max(1, Math.ceil(limit.waitMs / 1000)))).code(429).send({ error: "rate_limited", message: "Too many requests. Wait a moment and try again.", retryAfterMs: limit.waitMs });
    }
  } catch {
    return reply.code(503).send({ error: "rate_limiter_unavailable", message: "The match service is temporarily unavailable. Try again shortly." });
  }
});

function fail(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function readDeviceId(request) {
  const value = request.headers["x-device-id"];
  if (typeof value !== "string" || !deviceIdPattern.test(value)) throw fail(400, "invalid_device_id", "Send a valid UUID in X-Device-ID.");
  return value.toLowerCase();
}

// Bots call from the server itself, so their country comes from bot_devices, never the request address.
function keepBotCountry(otherwise) {
  return `CASE WHEN players.is_bot
    THEN COALESCE((SELECT b.country_code FROM bot_devices b WHERE b.player_id = players.id), players.country_code)
    ELSE ${otherwise} END`;
}

async function ensurePlayer(deviceId, countryCode) {
  if (countryCode !== undefined && !countryNames.has(countryCode)) throw fail(400, "invalid_country", "Choose a supported country.");
  const deviceHash = createHash("sha256").update(deviceId).digest("hex");
  const id = randomUUID();
  const result = await pool.query(
    `INSERT INTO players (id, device_id_hash, country_code)
     VALUES ($1, $2, COALESCE($3, 'Indonesia'))
     ON CONFLICT (device_id_hash) DO UPDATE
       SET last_seen_at = now(), country_code = ${keepBotCountry("COALESCE($3, players.country_code)")}
     RETURNING id, country_code, created_at`,
    [id, deviceHash, countryCode ?? null],
  );
  const player = result.rows[0];
  await pool.query(
    `INSERT INTO player_ratings (player_id, mode) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`,
    [player.id, modes],
  );
  await pool.query(
    `INSERT INTO country_ratings (country_code, mode) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`,
    [player.country_code, modes],
  );
  return player;
}

async function resolvePlayer(request) {
  const deviceId = readDeviceId(request);
  const countryCode = countryFromRequestIp(request);
  const sessionToken = readCookie(request.headers.cookie, googleSessionCookieName);
  if (sessionToken) {
    const tokenHash = createHash("sha256").update(sessionToken).digest("hex");
    const result = await pool.query(
      `SELECT p.id, p.country_code, p.created_at, g.email, g.display_name, g.avatar_url
       FROM auth_sessions s
       JOIN players p ON p.id = s.player_id
       JOIN google_identities g ON g.player_id = p.id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [tokenHash],
    );
    if (result.rows[0]) {
      await pool.query("UPDATE auth_sessions SET last_seen_at = now() WHERE token_hash = $1", [tokenHash]);
      const updated = await pool.query(
        `UPDATE players SET last_seen_at = now(), country_code = ${keepBotCountry("$2")} WHERE id = $1 RETURNING id, country_code, created_at`,
        [result.rows[0].id, countryCode],
      );
      return {
        ...updated.rows[0],
        identity: "google",
        googleProfile: {
          email: result.rows[0].email,
          displayName: result.rows[0].display_name,
          avatarUrl: result.rows[0].avatar_url,
        },
      };
    }
    await pool.query("DELETE FROM auth_sessions WHERE token_hash = $1 AND expires_at <= now()", [tokenHash]);
  }

  return { ...(await ensurePlayer(deviceId, countryCode)), identity: "guest", googleProfile: null };
}

function googleOAuthClient() {
  if (!config.googleClientId || !config.googleClientSecret) return null;
  return new OAuth2Client(config.googleClientId, config.googleClientSecret, config.googleRedirectUri);
}

function googleAuthRedirect(reply, result) {
  const location = `https://${canonicalDomain}/?google=${encodeURIComponent(result)}`;
  return reply.code(303).header("Location", location).send();
}

function checkMode(mode) {
  if (!config.modes.has(mode)) throw fail(400, "invalid_mode", "Choose a supported trivia mode.");
  return mode;
}

async function activeMatchFor(playerId) {
  const result = await pool.query(
    "SELECT id FROM matches WHERE status = 'active' AND (player_a_id = $1 OR player_b_id = $1) ORDER BY created_at DESC LIMIT 1",
    [playerId],
  );
  return result.rows[0]?.id ?? null;
}

async function pendingInviteFor(playerId) {
  const ownerKey = `friend:owner:${playerId}`;
  const code = await redis.get(ownerKey);
  if (!code) return null;
  const raw = await redis.get(`friend:invite:${code}`);
  if (!raw) {
    await redis.del(ownerKey);
    return null;
  }
  const invite = JSON.parse(raw);
  if (invite.matchId) {
    await redis.del(ownerKey);
    return null;
  }
  return { code, mode: invite.mode };
}

async function cancelPendingInviteFor(playerId, keepCode) {
  const ownerKey = `friend:owner:${playerId}`;
  const ownCode = await redis.get(ownerKey);
  if (!ownCode || ownCode === keepCode) return;
  const lockKey = `friend:lock:${ownCode}`;
  const lockToken = randomUUID();
  let acquired = false;
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (await redis.set(lockKey, lockToken, { NX: true, PX: 30000 })) {
      acquired = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!acquired) throw fail(409, "invite_busy", "Your existing invite is being joined. Try opening this link again shortly.");
  try {
    const inviteKey = `friend:invite:${ownCode}`;
    const raw = await redis.get(inviteKey);
    if (raw) {
      const invite = JSON.parse(raw);
      if (invite.ownerId === playerId && !invite.matchId) await redis.del(inviteKey);
    }
    if (await redis.get(ownerKey) === ownCode) await redis.del(ownerKey);
  } finally {
    await releaseLock(redis, lockKey, lockToken).catch(() => {});
  }
}

async function acquireAllQueueLocks() {
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const locks = [];
    for (const mode of config.modes) {
      const key = `matchmaking:lock:${mode}`;
      const token = randomUUID();
      if (!(await redis.set(key, token, { NX: true, PX: 120000 }))) break;
      locks.push({ key, token });
    }
    if (locks.length === config.modes.size) return locks;
    await Promise.all(locks.map(({ key: heldKey, token: heldToken }) => releaseLock(redis, heldKey, heldToken).catch(() => {})));
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw fail(503, "queue_busy", "Matchmaking is updating. Try creating the invite again in a moment.");
}

async function releaseQueueLocks(locks) {
  await Promise.all(locks.map(({ key, token }) => releaseLock(redis, key, token).catch(() => {})));
}

async function settleMatch(matchId) {
  const client = await pool.connect();
  let leaderboardUpdates = [];
  try {
    await client.query("BEGIN");
    const matchResultRow = await client.query("SELECT * FROM matches WHERE id = $1 FOR UPDATE", [matchId]);
    const match = matchResultRow.rows[0];
    if (!match || match.status !== "completed" || match.rating_settled) {
      await client.query("COMMIT");
      return;
    }
    if (!match.rated) {
      await client.query("UPDATE matches SET rating_settled = true WHERE id = $1", [matchId]);
      await client.query("COMMIT");
      return;
    }

    await lockPlayers(client, [match.player_a_id, match.player_b_id]);
    const resultA = match.forfeit_player_id
      ? (match.forfeit_player_id === match.player_a_id ? 0 : 1)
      : matchResult(match.score_a, match.score_b);
    const resultB = 1 - resultA;
    const participantRows = await client.query("SELECT id, is_bot FROM players WHERE id = ANY($1::uuid[])", [[match.player_a_id, match.player_b_id]]);
    const botById = new Map(participantRows.rows.map((row) => [row.id, row.is_bot]));
    const playerABot = botById.get(match.player_a_id) === true;
    const playerBBot = botById.get(match.player_b_id) === true;
    const ratingRows = await client.query(
      "SELECT player_id, rating, games FROM player_ratings WHERE mode = $1 AND player_id = ANY($2::uuid[]) FOR UPDATE",
      [match.mode, [match.player_a_id, match.player_b_id]],
    );
    const ratingByPlayer = new Map(ratingRows.rows.map((row) => [row.player_id, row]));
    const playerA = ratingByPlayer.get(match.player_a_id);
    const playerB = ratingByPlayer.get(match.player_b_id);
    if (!playerA || !playerB) throw new Error("Missing player rating rows");
    const nextA = calculateElo(playerA.rating, playerB.rating, playerA.games, resultA, match.forfeit_player_id === match.player_a_id ? 2 : 1);
    const nextB = calculateElo(playerB.rating, playerA.rating, playerB.games, resultB, match.forfeit_player_id === match.player_b_id ? 2 : 1);

    await applyRating(client, { matchId, mode: match.mode, scope: "player", subjectId: match.player_a_id, old: playerA, next: nextA, result: resultA, correct: match.correct_a });
    await applyRating(client, { matchId, mode: match.mode, scope: "player", subjectId: match.player_b_id, old: playerB, next: nextB, result: resultB, correct: match.correct_b });
    if (!playerABot && playerA.games + 1 >= 5) leaderboardUpdates.push({ scope: "players", mode: match.mode, subjectId: match.player_a_id, rating: nextA.rating });
    if (!playerBBot && playerB.games + 1 >= 5) leaderboardUpdates.push({ scope: "players", mode: match.mode, subjectId: match.player_b_id, rating: nextB.rating });

    if (match.country_a !== match.country_b) {
      const countryRows = await client.query(
        "SELECT country_code, rating, games FROM country_ratings WHERE mode = $1 AND country_code = ANY($2::text[]) FOR UPDATE",
        [match.mode, [match.country_a, match.country_b]],
      );
      const byCountry = new Map(countryRows.rows.map((row) => [row.country_code, row]));
      const countryA = byCountry.get(match.country_a) ?? { rating: 1500, games: 0 };
      const countryB = byCountry.get(match.country_b) ?? { rating: 1500, games: 0 };
      const nextCountryA = calculateElo(countryA.rating, countryB.rating, countryA.games, resultA);
      const nextCountryB = calculateElo(countryB.rating, countryA.rating, countryB.games, resultB);
      await applyCountryRating(client, { matchId, mode: match.mode, country: match.country_a, old: countryA, next: nextCountryA, result: resultA });
      await applyCountryRating(client, { matchId, mode: match.mode, country: match.country_b, old: countryB, next: nextCountryB, result: resultB });
      leaderboardUpdates.push({ scope: "countries", mode: match.mode, subjectId: match.country_a, rating: nextCountryA.rating }, { scope: "countries", mode: match.mode, subjectId: match.country_b, rating: nextCountryB.rating });
    }
    await client.query("UPDATE matches SET rating_settled = true, rating_reason = 'settled' WHERE id = $1", [matchId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  try {
    await updateLeaderboardIndexes(redis, leaderboardUpdates);
  } catch (error) {
    app.log.warn({ type: error?.name ?? "RedisError", matchId }, "Leaderboard index update deferred; PostgreSQL remains authoritative");
  }
}

async function applyRating(client, { matchId, mode, scope, subjectId, old, next, result, correct }) {
  const wins = result === 1 ? 1 : 0;
  const draws = result === 0.5 ? 1 : 0;
  const losses = result === 0 ? 1 : 0;
  await client.query(
    `UPDATE player_ratings SET rating = $3, games = games + 1, wins = wins + $4, draws = draws + $5,
       losses = losses + $6, correct_answers = correct_answers + $7, updated_at = now()
     WHERE player_id = $1 AND mode = $2`,
    [subjectId, mode, next.rating, wins, draws, losses, correct],
  );
  await client.query(
    `INSERT INTO rating_events (match_id, scope, subject_id, mode, before_rating, after_rating, delta)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING`,
    [matchId, scope, subjectId, mode, old.rating, next.rating, next.delta],
  );
}

async function applyCountryRating(client, { matchId, mode, country, old, next, result }) {
  const wins = result === 1 ? 1 : 0;
  const draws = result === 0.5 ? 1 : 0;
  const losses = result === 0 ? 1 : 0;
  await client.query(
    `INSERT INTO country_ratings (country_code, mode, rating, games, wins, draws, losses)
     VALUES ($1, $2, $3, 1, $4, $5, $6)
     ON CONFLICT (country_code, mode) DO UPDATE SET rating = $3, games = country_ratings.games + 1,
       wins = country_ratings.wins + $4, draws = country_ratings.draws + $5, losses = country_ratings.losses + $6, updated_at = now()`,
    [country, mode, next.rating, wins, draws, losses],
  );
  await client.query(
    `INSERT INTO rating_events (match_id, scope, subject_id, mode, before_rating, after_rating, delta)
     VALUES ($1, 'country', $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
    [matchId, country, mode, old.rating, next.rating, next.delta],
  );
}

async function settleIfComplete(matchId) {
  const result = await pool.query("SELECT status FROM matches WHERE id = $1", [matchId]);
  if (result.rows[0]?.status === "completed") await settleMatch(matchId);
}

async function forfeitActiveMatch(matchId, playerId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query("SELECT * FROM matches WHERE id = $1 FOR UPDATE", [matchId]);
    const match = result.rows[0];
    if (!match) throw fail(404, "match_not_found", "Match not found.");
    if (![match.player_a_id, match.player_b_id].includes(playerId)) throw fail(403, "not_a_player", "This device is not in this match.");
    if (match.status === "active") {
      await client.query("UPDATE matches SET status = 'completed', completed_at = now(), forfeit_player_id = $2, version = version + 1 WHERE id = $1", [match.id, playerId]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await settleIfComplete(matchId);
}

function safeSnapshotRound(round, index) {
  return { index, mode: round.mode, prompt: round.prompt, options: round.options, film: { id: round.film.id, backdropPath: round.film.backdropPath } };
}

async function advanceMatch(matchId) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query("SELECT * FROM matches WHERE id = $1 FOR UPDATE", [matchId]);
    const match = result.rows[0];
    if (!match || match.status !== "active") {
      await client.query("COMMIT");
      return;
    }
    let answers = await client.query("SELECT player_id, points, is_correct FROM match_answers WHERE match_id = $1 AND round_index = $2", [matchId, match.current_round]);
    const expired = Date.now() >= new Date(match.deadline_at).getTime();
    if (!match.reveal_until && answers.rowCount < 2 && !expired) {
      await client.query("COMMIT");
      return;
    }
    if (!match.reveal_until && expired && answers.rowCount < 2) {
      const answered = new Set(answers.rows.map((row) => row.player_id));
      for (const playerId of [match.player_a_id, match.player_b_id]) {
        if (!answered.has(playerId)) {
          await client.query(
            `INSERT INTO match_answers (match_id, round_index, player_id, option_index, is_correct, idempotency_key)
             VALUES ($1, $2, $3, -1, false, $4) ON CONFLICT DO NOTHING`,
            [matchId, match.current_round, playerId, timeoutAnswerKey(matchId, match.current_round, playerId)],
          );
        }
      }
      answers = await client.query("SELECT player_id, points, is_correct FROM match_answers WHERE match_id = $1 AND round_index = $2", [matchId, match.current_round]);
    }
    if (!match.reveal_until) {
      const answerByPlayer = new Map(answers.rows.map((row) => [row.player_id, row]));
      const answerA = answerByPlayer.get(match.player_a_id);
      const answerB = answerByPlayer.get(match.player_b_id);
      await client.query(
        `UPDATE matches SET score_a = score_a + $2, score_b = score_b + $3,
           correct_a = correct_a + $4, correct_b = correct_b + $5,
           reveal_until = now() + interval '2.5 seconds', version = version + 1
         WHERE id = $1`,
        [matchId, answerA?.points ?? 0, answerB?.points ?? 0, Number(answerA?.is_correct ?? false), Number(answerB?.is_correct ?? false)],
      );
      await client.query("COMMIT");
      return;
    }
    if (Date.now() < new Date(match.reveal_until).getTime()) {
      await client.query("COMMIT");
      return;
    }
    if (match.current_round >= 4) {
      await client.query("UPDATE matches SET status = 'completed', completed_at = now(), reveal_until = NULL, version = version + 1 WHERE id = $1", [matchId]);
    } else {
      await client.query("UPDATE matches SET current_round = current_round + 1, deadline_at = now() + interval '15 seconds', reveal_until = NULL, version = version + 1 WHERE id = $1", [matchId]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await settleIfComplete(matchId);
}

async function matchSnapshot(matchId, playerId) {
  const access = await pool.query("SELECT player_a_id, player_b_id FROM matches WHERE id = $1", [matchId]);
  if (!access.rows[0]) throw fail(404, "match_not_found", "Match not found.");
  if (playerId !== access.rows[0].player_a_id && playerId !== access.rows[0].player_b_id) throw fail(403, "not_a_player", "This device is not in this match.");
  await advanceMatch(matchId);
  const result = await pool.query("SELECT * FROM matches WHERE id = $1", [matchId]);
  const match = result.rows[0];
  if (!match) throw fail(404, "match_not_found", "Match not found.");
  if (playerId !== match.player_a_id && playerId !== match.player_b_id) throw fail(403, "not_a_player", "This device is not in this match.");
  const isA = playerId === match.player_a_id;
  if (match.status === "completed") {
    const ratings = await pool.query(
      `SELECT scope, subject_id, before_rating, after_rating, delta,
         delta > 0 AND NOT EXISTS (
           SELECT 1 FROM rating_events past
           WHERE past.scope = e.scope AND past.subject_id = e.subject_id AND past.mode = e.mode
             AND past.match_id <> e.match_id AND past.created_at <= e.created_at
             AND GREATEST(past.before_rating, past.after_rating) >= e.after_rating
         ) AS is_best
       FROM rating_events e WHERE match_id = $1`,
      [matchId],
    );
    const answers = await pool.query("SELECT round_index, player_id, option_index, is_correct, points FROM match_answers WHERE match_id = $1 ORDER BY round_index, submitted_at", [matchId]);
    const reviewCount = match.forfeit_player_id ? Math.min(match.current_round + Number(Boolean(match.reveal_until)), match.questions.length) : match.questions.length;
    const roundResults = match.questions.slice(0, reviewCount).map((_, index) => buildRoundReview(match, index, playerId, answers.rows));
    return {
      id: match.id,
      status: match.status,
      mode: match.mode,
      score: { you: isA ? match.score_a : match.score_b, opponent: isA ? match.score_b : match.score_a },
      you: { id: playerId, country: isA ? match.country_a : match.country_b, score: isA ? match.score_a : match.score_b, correct: isA ? match.correct_a : match.correct_b, answered: true },
      opponent: { country: isA ? match.country_b : match.country_a, score: isA ? match.score_b : match.score_a, correct: isA ? match.correct_b : match.correct_a, answered: true },
      rated: match.rated,
      forfeited: Boolean(match.forfeit_player_id),
      youForfeited: match.forfeit_player_id === playerId,
      ratings: ratings.rows,
      roundResults,
      ratingSettled: match.rating_settled,
      ratingReason: match.rating_reason,
      version: match.version,
    };
  }
  const answerResult = await pool.query("SELECT player_id, option_index FROM match_answers WHERE match_id = $1 AND round_index = $2", [matchId, match.current_round]);
  let roundReview = null;
  let finishedRounds = [];
  const reviewIndex = match.reveal_until ? match.current_round : match.current_round - 1;
  if (reviewIndex >= 0) {
    const previousAnswers = await pool.query("SELECT round_index, player_id, option_index, is_correct, points FROM match_answers WHERE match_id = $1 AND round_index <= $2", [matchId, reviewIndex]);
    const reviews = match.questions.slice(0, reviewIndex + 1).map((_, index) => buildRoundReview(match, index, playerId, previousAnswers.rows));
    roundReview = reviews.at(-1);
    finishedRounds = reviews.map((review) => ({ you: review.you.correct, opponent: review.opponent.correct }));
  }
  const answerByPlayer = new Map(answerResult.rows.map((row) => [row.player_id, row]));
  const questions = match.questions;
  return {
    id: match.id,
    status: match.status,
    mode: match.mode,
    rated: match.rated,
    forfeited: false,
    roundIndex: match.current_round,
    deadlineAt: match.deadline_at,
    question: safeSnapshotRound(questions[match.current_round], match.current_round),
    roundReview,
    finishedRounds,
    you: { id: playerId, country: isA ? match.country_a : match.country_b, score: isA ? match.score_a : match.score_b, correct: isA ? match.correct_a : match.correct_b, answered: answerByPlayer.has(playerId), optionIndex: answerByPlayer.get(playerId)?.option_index ?? null },
    opponent: { country: isA ? match.country_b : match.country_a, score: isA ? match.score_b : match.score_a, correct: isA ? match.correct_b : match.correct_a, answered: answerByPlayer.has(isA ? match.player_b_id : match.player_a_id) },
    version: match.version,
  };
}

function buildRoundReview(match, index, playerId, answerRows) {
  const rows = answerRows.filter((row) => row.round_index === index);
  const youAnswer = rows.find((row) => row.player_id === playerId);
  const opponentId = playerId === match.player_a_id ? match.player_b_id : match.player_a_id;
  const opponentAnswer = rows.find((row) => row.player_id === opponentId);
  const question = match.questions[index];
  const answerIndex = Number.isInteger(question.answerIndex) ? question.answerIndex : question.options.indexOf(question.answer);
  const summarize = (row) => ({ optionIndex: row?.option_index ?? -1, correct: row?.is_correct ?? false, points: row?.points ?? 0 });
  return {
    index,
    mode: question.mode ?? match.mode,
    prompt: question.prompt,
    filmTitle: question.film.title,
    filmYear: question.film.year,
    options: question.options,
    answerIndex,
    you: summarize(youAnswer),
    opponent: summarize(opponentAnswer),
  };
}

app.setErrorHandler((error, request, reply) => {
  if (error.statusCode) return reply.code(error.statusCode).send({ error: error.code ?? "request_failed", message: error.message });
  request.log.error({ err: error, type: error?.name ?? "Error" }, "Unhandled API error");
  return reply.code(500).send({ error: "internal_error" });
});

app.get("/health", async () => {
  await Promise.all([pool.query("SELECT 1"), redis.ping()]);
  return { ok: true, service: "cinema-league-api" };
});

app.get("/api/films", async (_request, reply) => reply.header("Cache-Control", "no-store").code(404).send({ error: "not_found" }));

app.post("/v1/guest/session", async (request, reply) => {
  const player = await resolvePlayer(request);
  return reply.code(200).send({ playerId: player.id, countryCode: player.country_code, identity: player.identity, googleProfile: player.googleProfile, googleAuthAvailable: Boolean(config.googleClientId && config.googleClientSecret), ...(await getAccount(pool, player.id)), activeMatchId: await activeMatchFor(player.id), pendingInvite: await pendingInviteFor(player.id), ratings: await getPlayerRatings(pool, player.id) });
});

app.post("/v1/auth/google/start", async (request) => {
  const client = googleOAuthClient();
  if (!client) throw fail(503, "google_auth_unavailable", "Google sign-in has not been configured yet.");
  const player = await resolvePlayer(request);
  const state = randomBytes(32).toString("base64url");
  const stateKey = `auth:google:state:${createHash("sha256").update(state).digest("hex")}`;
  await redis.set(stateKey, JSON.stringify({ playerId: player.id }), { EX: 600, NX: true });
  const authorizationUrl = client.generateAuthUrl({
    access_type: "online",
    prompt: "select_account",
    scope: ["openid", "email", "profile"],
    state,
  });
  return { authorizationUrl };
});

app.get("/v1/auth/google/callback", async (request, reply) => {
  const client = googleOAuthClient();
  if (!client) return googleAuthRedirect(reply, "unavailable");
  const { code, error, state } = request.query ?? {};
  if (error) return googleAuthRedirect(reply, "cancelled");
  if (typeof code !== "string" || typeof state !== "string") return googleAuthRedirect(reply, "failed");

  const stateKey = `auth:google:state:${createHash("sha256").update(state).digest("hex")}`;
  const rawState = await redis.get(stateKey);
  if (!rawState) return googleAuthRedirect(reply, "expired");
  await redis.del(stateKey);

  try {
    const { tokens } = await client.getToken(code);
    if (!tokens.id_token) return googleAuthRedirect(reply, "failed");
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: config.googleClientId });
    const googleProfile = googleProfileFromPayload(ticket.getPayload());
    if (!googleProfile) return googleAuthRedirect(reply, "unverified");

    const pending = JSON.parse(rawState);
    const db = await pool.connect();
    let sessionToken;
    try {
      await db.query("BEGIN");
      const existing = await db.query("SELECT player_id FROM google_identities WHERE google_sub = $1 FOR UPDATE", [googleProfile.subject]);
      let playerId;
      if (existing.rows[0]) {
        playerId = existing.rows[0].player_id;
        await db.query(
          "UPDATE google_identities SET email = $2, display_name = $3, avatar_url = $4, updated_at = now() WHERE google_sub = $1",
          [googleProfile.subject, googleProfile.email, googleProfile.displayName, googleProfile.avatarUrl],
        );
      } else {
        const guest = await db.query("SELECT id FROM players WHERE id = $1", [pending.playerId]);
        if (!guest.rows[0]) throw new Error("Guest profile expired before Google sign-in completed.");
        const linked = await db.query("SELECT google_sub FROM google_identities WHERE player_id = $1", [pending.playerId]);
        if (linked.rows[0]) throw new Error("This profile is already linked to another Google account.");
        playerId = pending.playerId;
        await db.query(
          "INSERT INTO google_identities (google_sub, player_id, email, display_name, avatar_url) VALUES ($1, $2, $3, $4, $5)",
          [googleProfile.subject, playerId, googleProfile.email, googleProfile.displayName, googleProfile.avatarUrl],
        );
      }

      sessionToken = randomBytes(32).toString("base64url");
      const tokenHash = createHash("sha256").update(sessionToken).digest("hex");
      await db.query(
        "INSERT INTO auth_sessions (token_hash, player_id, expires_at) VALUES ($1, $2, now() + ($3 * interval '1 second'))",
        [tokenHash, playerId, googleSessionTtlSeconds],
      );
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }

    reply.header("Set-Cookie", googleSessionCookie(sessionToken));
    return googleAuthRedirect(reply, "success");
  } catch (error) {
    request.log.warn({ type: error?.name ?? "GoogleAuthError" }, "Google sign-in failed");
    return googleAuthRedirect(reply, "failed");
  }
});

app.post("/v1/auth/logout", async (request, reply) => {
  const sessionToken = readCookie(request.headers.cookie, googleSessionCookieName);
  if (sessionToken) {
    const tokenHash = createHash("sha256").update(sessionToken).digest("hex");
    await pool.query("DELETE FROM auth_sessions WHERE token_hash = $1", [tokenHash]);
  }
  return reply.header("Set-Cookie", clearGoogleSessionCookie()).send({ signedOut: true });
});

app.patch("/v1/me/country", async () => {
  throw fail(410, "country_auto_detected", "Your country is detected from your IP address and cannot be changed manually.");
});

app.get("/v1/me", async (request) => {
  const player = await resolvePlayer(request);
  return { playerId: player.id, countryCode: player.country_code, identity: player.identity, googleProfile: player.googleProfile, ...(await getAccount(pool, player.id)), activeMatchId: await activeMatchFor(player.id), pendingInvite: await pendingInviteFor(player.id), ratings: await getPlayerRatings(pool, player.id) };
});

app.patch("/v1/me/username", async (request) => {
  const player = await resolvePlayer(request);
  return setUsername(pool, player, request.body?.username);
});

app.get("/v1/leaderboard", async (request) => {
  const mode = checkMode(request.query.mode ?? "mainstream");
  const scope = request.query.scope ?? "players";
  if (scope !== "players" && scope !== "countries") throw fail(400, "invalid_scope", "Scope must be players or countries.");
  const requestedLimit = Number(request.query.limit ?? 50);
  if (!Number.isInteger(requestedLimit) || requestedLimit < 1) throw fail(400, "invalid_limit", "Limit must be a positive whole number.");
  const limit = Math.min(100, requestedLimit);
  const country = request.query.country ? readCountry(request.query.country) : null;
  return getLeaderboard(redis, pool, { mode, scope, limit, country });
});

// Public read-only statistics: no device ID, and no player is created or modified.
const publicStats = { config: { publicStats: true } };
app.get("/v1/leaderboard/players", publicStats, (request) => readSnapshot(pool, (db) => getPlayerBoard(db, {
  mode: checkMode(request.query.mode ?? "mixed"),
  page: request.query.page,
  search: request.query.q,
  country: request.query.country ? readCountry(request.query.country) : null,
  playerId: request.query.player,
  toCountry: countryRefFromName,
  handleOf: playerHandle,
  toRef: (row) => playerRef(row.player_id, row.country_code, row.username),
})));
app.get("/v1/players/:playerId/stats", publicStats, (request) => getPlayerStats(pool, redis, { playerId: request.params.playerId, query: request.query }));
app.get("/v1/players/:playerId/streaks", publicStats, (request) => getPlayerStreaks(pool, redis, { playerId: request.params.playerId }));
app.get("/v1/players/:playerId/matches", publicStats, (request) => getPlayerMatches(pool, { playerId: request.params.playerId, query: request.query }));
app.get("/v1/players/:playerId/matches/:matchId", publicStats, (request) => getPlayerMatch(pool, { playerId: request.params.playerId, matchId: request.params.matchId }));
app.get("/v1/countries/:code/stats", publicStats, (request) => getCountryStats(pool, redis, { code: request.params.code, query: request.query }));
app.get("/v1/countries/:code/matches", publicStats, (request) => getCountryMatches(pool, { code: request.params.code, query: request.query }));

app.post("/v1/matches/queue", async (request) => {
  const player = await resolvePlayer(request);
  return queuePlayer(player, checkMode(request.body?.mode ?? "mainstream"));
});

app.post("/v1/friends", async (request) => {
  const player = await resolvePlayer(request);
  const mode = checkMode(request.body?.mode ?? "mainstream");
  const locks = await acquireAllQueueLocks();
  try {
    if (await activeMatchFor(player.id)) throw fail(409, "active_match", "Finish your current match before creating an invite.");
    const ownerKey = `friend:owner:${player.id}`;
    const existingCode = await redis.get(ownerKey);
    if (existingCode) {
      const existingRaw = await redis.get(`friend:invite:${existingCode}`);
      if (existingRaw) {
        const existingInvite = JSON.parse(existingRaw);
        if (!existingInvite.matchId) return { status: "waiting", code: existingCode, mode: existingInvite.mode, expiresInSeconds: 1800 };
      }
      await redis.del(ownerKey);
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = randomBytes(4).toString("hex").toUpperCase();
      const invite = { ownerId: player.id, country: player.country_code, mode, matchId: null };
      const ownerSet = await redis.set(ownerKey, code, { NX: true, EX: 1800 });
      if (!ownerSet) throw fail(409, "invite_exists", "Cancel or finish your current friend invite first.");
      if (await redis.set(`friend:invite:${code}`, JSON.stringify(invite), { NX: true, EX: 1800 })) {
        await removePlayerFromQueues(redis, config.modes, player.id);
        return { status: "waiting", code, expiresInSeconds: 1800 };
      }
      await redis.del(ownerKey);
    }
    throw fail(503, "invite_unavailable", "Could not create a friend invite. Try again.");
  } finally {
    await releaseQueueLocks(locks);
  }
});

app.get("/v1/friends/:code", async (request) => {
  const player = await resolvePlayer(request);
  const code = String(request.params.code).replace(/[^a-f0-9]/gi, "").toUpperCase();
  const raw = await redis.get(`friend:invite:${code}`);
  if (!raw) throw fail(404, "invite_not_found", "This friend invite expired or does not exist.");
  const invite = JSON.parse(raw);
  if (invite.ownerId !== player.id) throw fail(403, "not_invite_owner", "Only the invite creator can check its status.");
  return { status: invite.matchId ? "matched" : "waiting", matchId: invite.matchId, mode: invite.mode };
});

app.post("/v1/friends/:code/join", async (request) => {
  const player = await resolvePlayer(request);
  const code = String(request.params.code).replace(/[^a-f0-9]/gi, "").toUpperCase();
  if (code.length !== 8) throw fail(400, "invalid_invite", "Enter the 8-character invite code.");
  await cancelPendingInviteFor(player.id, code);
  const inviteKey = `friend:invite:${code}`;
  const lockKey = `friend:lock:${code}`;
  const lockToken = randomUUID();
  const acquired = await redis.set(lockKey, lockToken, { NX: true, PX: 30000 });
  if (!acquired) return { status: "waiting" };
  try {
    const raw = await redis.get(inviteKey);
    if (!raw) throw fail(404, "invite_not_found", "This friend invite expired or does not exist.");
    const invite = JSON.parse(raw);
    if (invite.ownerId === player.id) throw fail(400, "cannot_join_own_invite", "Open the invite link on a different device to join.");
    if (invite.matchId) {
      const previous = await pool.query("SELECT player_a_id, player_b_id FROM matches WHERE id = $1", [invite.matchId]);
      if (!previous.rows[0] || ![previous.rows[0].player_a_id, previous.rows[0].player_b_id].includes(player.id)) {
        throw fail(409, "invite_already_joined", "This invite has already been used.");
      }
      const active = await activeMatchFor(player.id);
      if (active && active !== invite.matchId) await forfeitActiveMatch(active, player.id);
      return { status: "matched", matchId: invite.matchId, mode: invite.mode };
    }
    const active = await activeMatchFor(player.id);
    if (active) await forfeitActiveMatch(active, player.id);
    const catalog = await getFilmCatalog(redis, config);
    const questions = createQuestions(catalog.films, invite.mode);
    let created = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const matchId = randomUUID();
      created = await createMatchAtomically(pool, {
        id: matchId, mode: invite.mode, playerA: invite.ownerId, playerB: player.id,
        countryA: invite.country, countryB: player.country_code, questions, rated: false,
      });
      if (created.created) break;
      if (![created.active.player_a_id, created.active.player_b_id].includes(player.id)) {
        throw fail(409, "active_match", "The invite creator is already in a match.");
      }
      await forfeitActiveMatch(created.matchId, player.id);
    }
    if (!created?.created) throw fail(409, "active_match", "Could not clear your previous match. Try joining again.");
    const matchId = created.matchId;
    await redis.set(inviteKey, JSON.stringify({ ...invite, matchId }), { EX: 1800 });
    await redis.del(`friend:owner:${invite.ownerId}`);
    return { status: "matched", matchId, mode: invite.mode };
  } finally {
    await releaseLock(redis, lockKey, lockToken).catch(() => {});
  }
});

app.delete("/v1/friends/:code", async (request) => {
  const player = await resolvePlayer(request);
  const code = String(request.params.code).replace(/[^a-f0-9]/gi, "").toUpperCase();
  const lockKey = `friend:lock:${code}`;
  const lockToken = randomUUID();
  if (!(await redis.set(lockKey, lockToken, { NX: true, PX: 30000 }))) return { status: "waiting" };
  const key = `friend:invite:${code}`;
  try {
    const raw = await redis.get(key);
    if (!raw) return { status: "expired" };
    const invite = JSON.parse(raw);
    if (invite.ownerId !== player.id) throw fail(403, "not_invite_owner", "Only the invite creator can cancel it.");
    if (!invite.matchId) {
      await redis.del(key);
      await redis.del(`friend:owner:${invite.ownerId}`);
    }
    return { status: invite.matchId ? "matched" : "cancelled", matchId: invite.matchId };
  } finally {
    await releaseLock(redis, lockKey, lockToken).catch(() => {});
  }
});

async function queuePlayer(player, mode) {
  if (await redis.get(`friend:owner:${player.id}`)) throw fail(409, "invite_exists", "Cancel your friend invite before entering public matchmaking.");
  const playerLockKey = `matchmaking:player-lock:${player.id}`;
  const playerLockToken = randomUUID();
  const playerLocked = await redis.set(playerLockKey, playerLockToken, { NX: true, PX: 120000 });
  if (!playerLocked) return { status: "queued" };
  try {
    const activeMatch = await activeMatchFor(player.id);
    if (activeMatch) return { status: "matched", matchId: activeMatch };
    const resultKey = `matchmaking:result:${mode}:${player.id}`;
    const matched = await redis.get(resultKey);
    if (matched) {
      const status = await pool.query("SELECT status FROM matches WHERE id = $1", [matched]);
      if (status.rows[0]?.status === "active") return { status: "matched", matchId: matched };
      await redis.del(resultKey);
    }

    const lockKey = `matchmaking:lock:${mode}`;
    const lockToken = randomUUID();
    const acquired = await redis.set(lockKey, lockToken, { NX: true, PX: 120000 });
    if (!acquired) return { status: "queued" };
    try {
      const catalog = await getFilmCatalog(redis, config);
      const queueKey = `matchmaking:queue:${mode}`;
      await redis.zRemRangeByScore(queueKey, 0, Date.now() - 120000);
      const waitingIds = await redis.zRange(queueKey, 0, 19);
      const waiting = [];
      for (const id of waitingIds) {
        if (await redis.get(`friend:owner:${id}`)) await redis.zRem(queueKey, id);
        else waiting.push(id);
      }
      const ratingsResult = await pool.query(
        "SELECT player_id::text AS id, rating FROM player_ratings WHERE mode = $1 AND player_id = ANY($2::uuid[])",
        [mode, [player.id, ...waiting]],
      );
      const ratingById = new Map(ratingsResult.rows.map((row) => [row.id, Number(row.rating)]));
      const playerRating = ratingById.get(player.id) ?? 1200;
      const opponentId = chooseOpponent(waiting, player.id, playerRating, ratingById, 200);
      if (!opponentId) {
        await redis.zAdd(queueKey, [{ score: Date.now(), value: player.id }]);
        return { status: "queued" };
      }
      const opponentResult = await pool.query("SELECT id, country_code FROM players WHERE id = $1", [opponentId]);
      const opponent = opponentResult.rows[0];
      if (!opponent || await activeMatchFor(opponentId)) {
        await redis.zRem(queueKey, opponentId);
        await redis.zAdd(queueKey, [{ score: Date.now(), value: player.id }]);
        return { status: "queued" };
      }
      const questions = createQuestions(catalog.films, mode);
      const matchId = randomUUID();
      const created = await createMatchAtomically(pool, {
        id: matchId, mode, playerA: player.id, playerB: opponent.id,
        countryA: player.country_code, countryB: opponent.country_code, questions,
      });
      if (!created.created) {
        await redis.zRem(queueKey, [player.id, opponent.id]);
        const playerMatch = await activeMatchFor(player.id);
        if (playerMatch) return { status: "matched", matchId: playerMatch };
        await redis.zAdd(queueKey, [{ score: Date.now(), value: player.id }]);
        return { status: "queued" };
      }
      await redis.zRem(queueKey, [player.id, opponent.id]);
      await Promise.all([player.id, opponent.id].map((id) => redis.set(`matchmaking:result:${mode}:${id}`, matchId, { EX: 120 })));
      return { status: "matched", matchId };
    } finally {
      await releaseLock(redis, lockKey, lockToken).catch(() => {});
    }
  } finally {
    await releaseLock(redis, playerLockKey, playerLockToken).catch(() => {});
  }
}

app.delete("/v1/matches/queue", async (request) => {
  const player = await resolvePlayer(request);
  const mode = checkMode(request.query.mode ?? "mainstream");
  await redis.zRem(`matchmaking:queue:${mode}`, player.id);
  await redis.del(`matchmaking:result:${mode}:${player.id}`);
  return { status: "cancelled" };
});

app.get("/v1/matches/:id", async (request) => {
  const player = await resolvePlayer(request);
  return matchSnapshot(request.params.id, player.id);
});

app.post("/v1/matches/:id/forfeit", async (request) => {
  const player = await resolvePlayer(request);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query("SELECT * FROM matches WHERE id = $1 FOR UPDATE", [request.params.id]);
    const match = result.rows[0];
    if (!match) throw fail(404, "match_not_found", "Match not found.");
    if (player.id !== match.player_a_id && player.id !== match.player_b_id) throw fail(403, "not_a_player", "This device is not in this match.");
    if (match.status === "active") {
      await client.query("UPDATE matches SET status = 'completed', completed_at = now(), forfeit_player_id = $2, version = version + 1 WHERE id = $1", [match.id, player.id]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await settleIfComplete(request.params.id);
  return matchSnapshot(request.params.id, player.id);
});

async function rematchState(match, playerId) {
  const state = JSON.parse(await redis.get(`match:rematch:${match.id}`) ?? "null") ?? {};
  const modeVotes = state.modeVotes ?? Object.fromEntries((state.votes ?? []).map((id) => [id, state.mode ?? match.mode]));
  const opponentId = playerId === match.player_a_id ? match.player_b_id : match.player_a_id;
  return {
    status: state.matchId ? "matched" : state.closed ? "unavailable" : "waiting",
    matchId: state.matchId ?? null,
    reason: state.closed ?? null,
    mode: state.mode ?? modeVotes[opponentId] ?? match.mode,
    yourMode: modeVotes[playerId] ?? null,
    opponentMode: modeVotes[opponentId] ?? null,
    modeMismatch: Boolean(modeVotes[playerId] && modeVotes[opponentId] && modeVotes[playerId] !== modeVotes[opponentId]),
    youChangedMode: state.updatedBy === playerId,
    youRequested: Boolean(modeVotes[playerId]),
    opponentRequested: Boolean(modeVotes[opponentId]),
  };
}

app.get("/v1/matches/:id/rematch", async (request) => {
  const player = await resolvePlayer(request);
  const result = await pool.query("SELECT * FROM matches WHERE id = $1", [request.params.id]);
  const match = result.rows[0];
  if (!match) throw fail(404, "match_not_found", "Match not found.");
  if (![match.player_a_id, match.player_b_id].includes(player.id)) throw fail(403, "not_a_player", "This device is not in this match.");
  if (match.status !== "completed") throw fail(409, "match_active", "Finish the current match first.");
  return rematchState(match, player.id);
});

app.post("/v1/matches/:id/rematch", async (request) => {
  const player = await resolvePlayer(request);
  const result = await pool.query("SELECT * FROM matches WHERE id = $1", [request.params.id]);
  const match = result.rows[0];
  if (!match) throw fail(404, "match_not_found", "Match not found.");
  if (![match.player_a_id, match.player_b_id].includes(player.id)) throw fail(403, "not_a_player", "This device is not in this match.");
  if (match.status !== "completed") throw fail(409, "match_active", "Finish the current match first.");
  const requestedMode = checkMode(request.body?.mode ?? match.mode);
  const stateKey = `match:rematch:${match.id}`;
  const lockKey = `match:rematch:lock:${match.id}`;
  const lockToken = randomUUID();
  if (!(await redis.set(lockKey, lockToken, { NX: true, PX: 30000 }))) return rematchState(match, player.id);
  try {
    const state = JSON.parse(await redis.get(stateKey) ?? "null") ?? {};
    if (state.matchId) return { status: "matched", matchId: state.matchId, youRequested: true, opponentRequested: true };
    if (state.closed) return rematchState(match, player.id);
    state.modeVotes ??= Object.fromEntries((state.votes ?? []).map((id) => [id, state.mode ?? match.mode]));
    if (await activeMatchFor(match.player_a_id) || await activeMatchFor(match.player_b_id)) {
      state.closed = "active_match";
      await redis.set(stateKey, JSON.stringify(state), { EX: 600 });
      return rematchState(match, player.id);
    }
    const opponentId = player.id === match.player_a_id ? match.player_b_id : match.player_a_id;
    const opponentResult = await pool.query("SELECT is_bot, country_code FROM players WHERE id = $1", [opponentId]);
    state.modeVotes = voteRematchMode(state.modeVotes, player.id, opponentId, requestedMode, opponentResult.rows[0]?.is_bot === true);
    state.mode = requestedMode;
    state.updatedBy = player.id;
    if (!rematchModesMatch(state.modeVotes, match.player_a_id, match.player_b_id)) {
      await redis.set(stateKey, JSON.stringify(state), { EX: 600 });
      return rematchState(match, player.id);
    }
    const catalog = await getFilmCatalog(redis, config);
    const rematchMode = state.modeVotes[match.player_a_id];
    const questions = createQuestions(catalog.films, rematchMode);
    const created = await createMatchAtomically(pool, {
      id: randomUUID(), mode: rematchMode, playerA: match.player_a_id, playerB: match.player_b_id,
      // A bot's snapshot may predate the bot-country repair, so use its current country.
      countryA: opponentId === match.player_a_id && opponentResult.rows[0]?.is_bot ? opponentResult.rows[0].country_code : match.country_a,
      countryB: opponentId === match.player_b_id && opponentResult.rows[0]?.is_bot ? opponentResult.rows[0].country_code : match.country_b,
      questions, rated: match.rated,
    });
    if (!created.created && ![created.active.player_a_id, created.active.player_b_id].includes(match.player_a_id)) {
      state.closed = "active_match";
      await redis.set(stateKey, JSON.stringify(state), { EX: 600 });
      throw fail(409, "active_match", "One of the players is already in another match.");
    }
    if (!created.created && ![created.active.player_a_id, created.active.player_b_id].includes(match.player_b_id)) {
      state.closed = "active_match";
      await redis.set(stateKey, JSON.stringify(state), { EX: 600 });
      throw fail(409, "active_match", "One of the players is already in another match.");
    }
    state.matchId = created.matchId;
    await redis.set(stateKey, JSON.stringify(state), { EX: 600 });
    return { status: "matched", matchId: created.matchId, youRequested: true, opponentRequested: true };
  } finally {
    await releaseLock(redis, lockKey, lockToken).catch(() => {});
  }
});

app.post("/v1/matches/:id/answers", async (request) => {
  const player = await resolvePlayer(request);
  const { roundIndex, optionIndex } = request.body ?? {};
  const idempotencyKey = request.headers["idempotency-key"];
  if (!Number.isInteger(roundIndex) || !Number.isInteger(optionIndex) || typeof idempotencyKey !== "string" || idempotencyKey.length < 8 || idempotencyKey.length > 120) {
    throw fail(400, "invalid_answer", "Round, option, and Idempotency-Key are required.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query("SELECT * FROM matches WHERE id = $1 FOR UPDATE", [request.params.id]);
    const match = result.rows[0];
    if (!match) throw fail(404, "match_not_found", "Match not found.");
    if (![match.player_a_id, match.player_b_id].includes(player.id)) throw fail(403, "not_a_player", "This device is not in this match.");
    if (match.status !== "active") throw fail(409, "match_finished", "This match is not active.");
    if (roundIndex !== match.current_round) throw fail(409, "round_changed", "The active round has changed.");
    if (Date.now() >= new Date(match.deadline_at).getTime()) throw fail(409, "answer_expired", "The answer deadline has passed.");
    const question = match.questions[roundIndex];
    if (optionIndex < 0 || optionIndex >= question.options.length) throw fail(400, "invalid_option", "Choose one of the displayed options.");
    const correct = question.options[optionIndex] === question.answer;
    const points = answerPoints(correct, match.deadline_at);
    const inserted = await client.query(
      `INSERT INTO match_answers (match_id, round_index, player_id, option_index, is_correct, points, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING player_id`,
      [match.id, roundIndex, player.id, optionIndex, correct, points, idempotencyKey],
    );
    if (inserted.rowCount) await client.query("UPDATE matches SET version = version + 1 WHERE id = $1", [match.id]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return matchSnapshot(request.params.id, player.id);
});

app.setNotFoundHandler(async (request, reply) => {
  if (request.method !== "GET" && request.method !== "HEAD") return reply.code(404).send({ error: "not_found" });
  // The site sends /v1 back to this API, so forwarding an unknown API path would loop.
  if (/^\/+v1(?:[/?#]|$)/i.test(request.raw.url ?? "")) return reply.code(404).send({ error: "not_found" });
  try {
    const upstreamUrl = new URL(request.raw.url ?? "/", config.frontendOrigin);
    const upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers: { accept: request.headers.accept ?? "*/*", "user-agent": "CinemaLeague/1.0" },
      signal: AbortSignal.timeout(15000),
    });
    for (const header of ["content-type", "cache-control", "etag", "last-modified"]) {
      const value = upstream.headers.get(header);
      if (value) reply.header(header, value);
    }
    if (request.method === "HEAD") return reply.code(upstream.status).send();
    return reply.code(upstream.status).send(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    request.log.error({ type: error?.name ?? "Error" }, "Frontend proxy request failed");
    return reply.code(502).send({ error: "frontend_unavailable" });
  }
});
app.addHook("onClose", async () => {
  await redis.quit();
  await pool.end();
});

await app.listen({ host: config.host, port: config.port });
app.log.info({ port: config.port }, "Cinema League API started");

const sweep = setInterval(async () => {
  try {
    const expired = await pool.query("SELECT id FROM matches WHERE status = 'active' AND deadline_at <= now() ORDER BY deadline_at LIMIT 50");
    for (const row of expired.rows) await matchSnapshot(row.id, (await pool.query("SELECT player_a_id FROM matches WHERE id = $1", [row.id])).rows[0]?.player_a_id);
  } catch (error) {
    app.log.warn({ type: error?.name ?? "Error" }, "Expired-match sweep failed");
  }
}, 1000);
sweep.unref();
