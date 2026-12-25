import test from "node:test";
import assert from "node:assert/strict";
import { getLeaderboard, REBUILD_SCRIPT, UPDATE_SCRIPT, updateLeaderboardIndexes } from "../src/leaderboard.mjs";

test("leaderboard reads sorted sets with Redis 6 ZREVRANGE WITHSCORES", async () => {
  const playerId = "00000000-0000-4000-8000-000000000001";
  const calls = [];
  const queries = [];
  const redis = {
    zCard: async () => 1,
    sendCommand: async (command) => {
      calls.push(command);
      return [playerId, "1240"];
    },
  };
  const pool = {
    query: async (sql, params) => {
      queries.push({ sql, params });
      return { rows: [{ member: playerId, rating: 1240, games: 5, wins: 4, draws: 0, losses: 1, country_code: "France" }] };
    },
  };

  const result = await getLeaderboard(redis, pool, { mode: "mainstream", scope: "players", limit: 10 });
  assert.equal(calls[0][0], "ZREVRANGE");
  assert.equal(calls[0].at(-1), "WITHSCORES");
  assert.equal(result.entries[0].rating, 1240);
  assert.equal(result.entries[0].country, "France");
  assert.equal(queries[0].params[2], 5);
});

test("an empty leaderboard result is cached briefly instead of querying PostgreSQL every request", async () => {
  let emptyCached = false;
  let databaseReads = 0;
  const redis = {
    zCard: async () => 0,
    exists: async () => Number(emptyCached),
    get: async () => null,
    eval: async () => { emptyCached = true; return 1; },
    sendCommand: async () => [],
  };
  const pool = { query: async () => { databaseReads += 1; return { rows: [] }; } };
  await getLeaderboard(redis, pool, { mode: "mixed", scope: "countries", limit: 10 });
  await getLeaderboard(redis, pool, { mode: "mixed", scope: "countries", limit: 10 });
  assert.equal(databaseReads, 1);
});

test("country ratings become visible after their first cross-country ranked game", async () => {
  const queries = [];
  let indexed = false;
  const redis = {
    zCard: async () => Number(indexed),
    exists: async () => 0,
    get: async () => null,
    eval: async () => { indexed = true; return 1; },
    sendCommand: async () => ["South Korea", "1508"],
  };
  const pool = {
    query: async (sql, params) => {
      queries.push({ sql, params });
      if (sql.includes("SELECT country_code AS member, rating FROM country_ratings")) return { rows: [{ member: "South Korea", rating: 1508 }] };
      return { rows: [{ member: "South Korea", rating: 1508, games: 1, wins: 1, draws: 0, losses: 0 }] };
    },
  };
  const result = await getLeaderboard(redis, pool, { mode: "mixed", scope: "countries", limit: 10 });
  assert.equal(queries[0].params[1], 1);
  assert.equal(result.entries[0].country, "South Korea");
  assert.equal(result.entries[0].games, 1);
});

test("a rating update drops the board and counts the change in one script", async () => {
  const calls = [];
  const redis = { eval: async (script, options) => { calls.push({ script, ...options }); return 1; } };
  await updateLeaderboardIndexes(redis, [{ scope: "players", mode: "mixed", subjectId: "abc", rating: 1250 }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].script, UPDATE_SCRIPT);
  assert.deepEqual(calls[0].keys, ["leaderboard:v3:players:mixed", "leaderboard:v3:empty:players:mixed", "leaderboard:v3:generation:players:mixed"]);
  assert.match(UPDATE_SCRIPT, /'INCR', KEYS\[3\]/);
  assert.match(UPDATE_SCRIPT, /'DEL', KEYS\[1\], KEYS\[2\]/);
});

test("a rebuild that raced a rating update reads again, and finally publishes briefly", async () => {
  const attempts = [];
  let reads = 0;
  const redis = {
    zCard: async () => 0,
    exists: async () => 0,
    get: async () => String(reads),
    eval: async (script, options) => { assert.equal(script, REBUILD_SCRIPT); attempts.push(options.arguments); return options.arguments[2] === "1" ? 1 : 0; },
    sendCommand: async () => [],
  };
  const pool = { query: async () => { reads += 1; return { rows: [{ member: "France", rating: 1510 }] }; } };
  await getLeaderboard(redis, pool, { mode: "mixed", scope: "countries", limit: 10 });
  assert.equal(reads, 3);
  assert.deepEqual(attempts.map((args) => args.slice(1)), [["60", "0", "1510", "France"], ["60", "0", "1510", "France"], ["5", "1", "1510", "France"]]);
});
