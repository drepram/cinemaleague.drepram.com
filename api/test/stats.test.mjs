import test from "node:test";
import assert from "node:assert/strict";
import { clientAddress } from "../src/client-address.mjs";
import { countryRefFromName } from "../src/countries.mjs";
import { timeoutAnswerKey } from "../src/game.mjs";
import { downsample, STATS_CONCURRENCY, STATS_QUEUE_LIMIT, getCountryMatches, getCountryStats, getPlayerMatch, getPlayerMatches, getPlayerStats, getPlayerStreaks, playerHandle, rankTimeline, streaks } from "../src/stats.mjs";

const me = "00000000-0000-4000-8000-000000000001";
const them = "00000000-0000-4000-8000-000000000002";
const matchId = "00000000-0000-4000-8000-000000000003";

const untouchable = { query: async () => assert.fail("invalid input must not reach PostgreSQL"), connect: async () => assert.fail("invalid input must not reach PostgreSQL") };
const noCache = { get: async () => null, set: async () => {} };

const rejects = (promise, statusCode, code) => assert.rejects(promise, (error) => error.statusCode === statusCode && error.code === code);

test("invalid input is rejected before any database work", async () => {
  await rejects(getPlayerStats(untouchable, noCache, { playerId: "nope", query: {} }), 400, "invalid_player_id");
  await rejects(getPlayerStats(untouchable, noCache, { playerId: me, query: { mode: "horror" } }), 400, "invalid_mode");
  await rejects(getPlayerStats(untouchable, noCache, { playerId: me, query: { mode: ["mixed", "world"] } }), 400, "invalid_mode");
  await rejects(getPlayerStats(untouchable, noCache, { playerId: me, query: { range: "1y" } }), 400, "invalid_range");
  await rejects(getPlayerStats(untouchable, noCache, { playerId: me, query: { range: "toString" } }), 400, "invalid_range");
  await rejects(getPlayerMatch(untouchable, { playerId: me, matchId: "1" }), 400, "invalid_match_id");
  await rejects(getCountryStats(untouchable, noCache, { code: "France", query: {} }), 400, "invalid_country");
  await rejects(getCountryStats(untouchable, noCache, { code: "QQ", query: {} }), 404, "country_not_found");
  for (const limit of ["0", "-1", "1.5", "ten", ["1", "2"]]) {
    await rejects(getPlayerMatches(untouchable, { playerId: me, query: { limit } }), 400, "invalid_limit");
  }
  await rejects(getCountryMatches(untouchable, { code: "FR", query: { opponent: "France" } }), 400, "invalid_opponent");
  for (const page of ["0", "-1", "1.5", "2001", "x", ["1", "2"]]) await rejects(getPlayerMatches(untouchable, { playerId: me, query: { page } }), 400, "invalid_page");
});

test("an unknown player is a 404", async () => {
  const pool = { query: async () => ({ rows: [] }) };
  await rejects(getPlayerMatches(pool, { playerId: me, query: {} }), 404, "player_not_found");
});

test("handles are stable, friendly, and independent of letter case", () => {
  assert.equal(playerHandle(me), playerHandle(me.toUpperCase()));
  assert.notEqual(playerHandle(me), playerHandle(them));
  assert.match(playerHandle(me), /^[A-Z][a-z]+ [A-Za-z-]+ \d{4}$/);
});

test("stored country names map to ISO codes", () => {
  assert.deepEqual(countryRefFromName("South Korea"), { code: "KR", name: "South Korea" });
  assert.equal(countryRefFromName("Atlantis").code, "ZZ");
});

test("streaks cover the current run, best wins, and best unbeaten", () => {
  const results = ["win", "win", "draw", "win", "loss", "draw", "draw"].map((result) => ({ result }));
  assert.deepEqual(streaks(results), { current: { result: "draw", length: 2 }, bestWin: 2, bestUnbeaten: 4 });
  assert.deepEqual(streaks([]), { current: null, bestWin: 0, bestUnbeaten: 0 });
});

test("rating history is capped at 500 points and keeps each day's last value", () => {
  const points = (days, perDay) => Array.from({ length: days * perDay }, (_, index) => ({ at: new Date(Date.UTC(2020, 0, 1 + Math.floor(index / perDay), index % perDay)).toISOString(), rating: index }));
  assert.equal(downsample(points(10, 3)).length, 30);
  const daily = downsample(points(200, 4));
  assert.equal(daily.length, 200);
  assert.equal(daily[0].rating, 3);
  const long = downsample(points(900, 2));
  assert.equal(long.length, 500);
  assert.equal(long[0].rating, 1);
  assert.equal(long.at(-1).rating, 1799);
});

function matchRow(overrides) {
  return {
    id: matchId, mode: "mixed", rated: true, completed_at: new Date("2026-01-02T03:04:05Z"), current_round: 1, forfeit_player_id: null,
    player_a_id: me, player_b_id: them, country_a: "France", country_b: "Japan", score_a: 400, score_b: 0, correct_a: 2, correct_b: 0,
    is_a: true, bot_a: false, bot_b: true, delta: -20, before_rating: 1200, after_rating: 1180, opponent_before: 1200, ...overrides,
  };
}

test("a forfeit is a loss for the forfeiter even while leading", async () => {
  const pool = {
    query: async (sql) => (sql.startsWith("SELECT id, country_code")
      ? { rows: [{ id: me }] }
      : { rows: [matchRow({ forfeit_player_id: me, total: "1" })] }),
  };
  const { matches, total } = await getPlayerMatches(pool, { playerId: me, query: {} });
  assert.equal(matches[0].result, "loss");
  assert.equal(matches[0].forfeit, "self");
  assert.equal("isBot" in matches[0].opponent, false);
  assert.equal(total, 1);
});

test("match detail shows only resolved rounds and tolerates missing answers and answerIndex", async () => {
  const question = { prompt: "Which film is this?", options: ["a", "b", "c", "d"], answer: "c", film: { title: "T", year: 1999, country: "France", backdropPath: "/x.jpg" } };
  const calls = [];
  const pool = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.startsWith("SELECT round_index")) {
        return { rows: [
          { round_index: 0, player_id: them, option_index: 2, is_correct: true, points: 190 },
          { round_index: 1, player_id: me, option_index: 2, is_correct: true, points: 190 },
        ] };
      }
      return { rows: [matchRow({ forfeit_player_id: them, resolved: 1, questions: [question, question] })] };
    },
  };
  const detail = await getPlayerMatch(pool, { playerId: me, matchId });
  assert.equal(detail.rounds.length, 1);
  assert.equal(detail.rounds[0].mode, "mixed");
  assert.equal(detail.rounds[0].answerIndex, 2);
  assert.deepEqual(detail.rounds[0].player, { optionIndex: -1, correct: false, points: 0 });
  assert.equal(detail.match.result, "win");
  assert.match(calls[0].sql, /m\.status = 'completed'/);
});

test("timeout answer keys are unique for every match", () => {
  assert.notEqual(timeoutAnswerKey(matchId, 0, me), timeoutAnswerKey(them, 0, me));
});

test("per-address limits ignore the caller-written X-Forwarded-For entry", () => {
  assert.equal(clientAddress({ headers: { "cf-connecting-ip": "203.0.113.7" }, ips: ["127.0.0.1", "10.0.0.1"], ip: "10.0.0.1" }), "203.0.113.7");
  // Fastify lists the socket first, then X-Forwarded-For from nearest to farthest.
  assert.equal(clientAddress({ headers: {}, ips: ["127.0.0.1", "198.51.100.2", "6.6.6.6"], ip: "6.6.6.6" }), "198.51.100.2");
  assert.equal(clientAddress({ headers: { "cf-connecting-ip": "junk" }, ips: ["127.0.0.1"], ip: "127.0.0.1" }), "127.0.0.1");
});

test("IPv6 callers share a limit per /64", () => {
  const address = (value) => clientAddress({ headers: { "cf-connecting-ip": value }, ips: ["127.0.0.1"], ip: "127.0.0.1" });
  assert.equal(address("2001:db8:1:2:aaaa::1"), "2001:db8:1:2::/64");
  assert.equal(address("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff"), "2001:db8:1:2::/64");
  assert.equal(address("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(address("::1"), "0:0:0:0::/64");
  assert.equal(address("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(address(`fe80::1%${"x".repeat(50)}`), "fe80:0:0:0::/64");
});

test("statistics leave database connections free and refuse an unbounded queue", async () => {
  let open = 0;
  let peak = 0;
  const gate = [];
  const pool = {
    query: async (sql) => {
      open += 1;
      peak = Math.max(peak, open);
      await new Promise((resolve) => gate.push(resolve));
      open -= 1;
      return { rows: sql.endsWith("AS total") ? [{ total: "0" }] : [] };
    },
  };
  const requests = Array.from({ length: STATS_CONCURRENCY + STATS_QUEUE_LIMIT }, () => getCountryMatches(pool, { code: "FR", query: {} }));
  await rejects(getCountryMatches(pool, { code: "FR", query: {} }), 503, "stats_busy");
  let finished = false;
  const all = Promise.all(requests).finally(() => { finished = true; });
  while (!finished) {
    gate.splice(0).forEach((release) => release());
    await new Promise((resolve) => setImmediate(resolve));
  }
  await all;
  assert.equal(peak, STATS_CONCURRENCY);
});

test("a statement timeout is a 503, not a 500", async () => {
  const client = {
    query: async (sql) => {
      if (sql.startsWith("SELECT id, country_code")) throw Object.assign(new Error("canceling statement"), { code: "57014" });
      return { rows: [] };
    },
    release: () => {},
  };
  await rejects(getPlayerStats({ connect: async () => client }, noCache, { playerId: me, query: {} }), 503, "stats_busy");
});

/** A pool that answers the player lookup and the streak query; rows are oldest first. */
function streakPool(rows, { found = true } = {}) {
  const client = {
    query: async (sql) => (sql.includes("FROM players WHERE id") ? { rows: found ? [{ id: me }] : [] } : sql.includes("generate_series") ? { rows } : { rows: [] }),
    release: () => {},
  };
  return { connect: async () => client };
}

/** A rated match seen from `me`, who is player A. */
function streakRow(completedAt, { score = [100, 0], forfeit = null, answers = [] } = {}) {
  return { is_a: true, completed_at: new Date(completedAt), player_a_id: me, player_b_id: them, score_a: score[0], score_b: score[1], forfeit_player_id: forfeit, answers };
}

const streaksAt = (rows, now) => getPlayerStreaks(streakPool(rows), noCache, { playerId: me }, () => new Date(now));

test("streaks reject a bad id and an unknown player", async () => {
  await rejects(getPlayerStreaks(untouchable, noCache, { playerId: "nope" }), 400, "invalid_player_id");
  await rejects(getPlayerStreaks(streakPool([], { found: false }), noCache, { playerId: me }), 404, "player_not_found");
});

test("a player with no matches has zero streaks and fourteen empty days", async () => {
  const result = await streaksAt([], "2026-03-02T12:00:00Z");
  assert.deepEqual([result.day.current, result.day.best, result.day.playedToday, result.day.resetsAt], [0, 0, false, "2026-03-03T00:00:00.000Z"]);
  assert.equal(result.day.days.length, 14);
  assert.deepEqual([result.day.days[0].day, result.day.days[13].day], ["2026-02-17", "2026-03-02"]);
  assert.ok(result.day.days.every((day) => day.matches === 0));
  assert.deepEqual([result.wins, result.answers], [{ current: 0, best: 0 }, { current: 0, best: 0 }]);
});

test("day streaks split at UTC midnight, survive until the end of the next day and break on a gap", async () => {
  const rows = ["2026-02-20T12:00:00Z", "2026-02-21T12:00:00Z", "2026-02-22T12:00:00Z", "2026-02-28T23:59:59.999Z", "2026-03-01T00:00:00Z", "2026-03-01T08:00:00Z"].map((at) => streakRow(at));
  const sameDay = (await streaksAt(rows, "2026-03-01T09:00:00Z")).day;
  assert.deepEqual([sameDay.current, sameDay.best, sameDay.playedToday], [2, 3, true]);
  assert.deepEqual(sameDay.days.slice(-2), [{ day: "2026-02-28", matches: 1 }, { day: "2026-03-01", matches: 2 }]);
  const lastMoment = (await streaksAt(rows, "2026-03-02T23:59:59.999Z")).day;
  assert.deepEqual([lastMoment.current, lastMoment.playedToday, lastMoment.resetsAt], [2, false, "2026-03-03T00:00:00.000Z"]);
  const missed = (await streaksAt(rows, "2026-03-03T00:00:00Z")).day;
  assert.deepEqual([missed.current, missed.best], [0, 3]);
});

test("forfeits and draws follow the result rules", async () => {
  const rows = [
    streakRow("2026-03-01T01:00:00Z"),
    // The forfeiting opponent was ahead on points.
    streakRow("2026-03-01T02:00:00Z", { score: [0, 200], forfeit: them }),
    streakRow("2026-03-01T03:00:00Z", { score: [50, 50] }),
    streakRow("2026-03-01T04:00:00Z"),
    streakRow("2026-03-02T04:00:00Z", { score: [200, 0], forfeit: me }),
  ];
  const result = await streaksAt(rows, "2026-03-02T05:00:00Z");
  assert.deepEqual(result.wins, { current: 0, best: 2 });
  assert.deepEqual([result.day.current, result.day.playedToday, result.day.days.at(-1).matches, result.day.days.at(-2).matches], [1, false, 0, 4]);
});

test("answer streaks run across matches", async () => {
  const rows = [
    streakRow("2026-03-01T01:00:00Z", { answers: [true, false, true, true, true] }),
    streakRow("2026-03-01T02:00:00Z", { answers: [] }),
    streakRow("2026-03-01T03:00:00Z", { answers: [true, true] }),
  ];
  assert.deepEqual((await streaksAt(rows, "2026-03-01T05:00:00Z")).answers, { current: 5, best: 5 });
});

test("a cached history never carries an old day boundary", async () => {
  const stored = new Map();
  const redis = { get: async (key) => stored.get(key) ?? null, set: async (key, value) => void stored.set(key, value) };
  let queries = 0;
  const source = streakPool([streakRow("2026-03-01T12:00:00Z")]);
  const pool = { connect: () => ((queries += 1), source.connect()) };
  const read = async (now) => (await getPlayerStreaks(pool, redis, { playerId: me }, () => new Date(now))).day;
  assert.deepEqual([(await read("2026-03-02T23:59:59Z")).current, (await read("2026-03-03T00:00:01Z")).current], [1, 0]);
  const next = await read("2026-03-03T00:00:01Z");
  assert.deepEqual([next.days.at(-1).day, next.resetsAt], ["2026-03-03", "2026-03-04T00:00:00.000Z"]);
  assert.equal(queries, 1);
});

test("rank history counts days the player did not play, and waits until they are ranked", () => {
  const row = (id, day, rating, games) => ({ id, day, rating, games });
  const rows = [row("b", "2026-01-01", 1300, 5), row("a", "2026-01-01", 1400, 4), row("a", "2026-01-02", 1250, 5), row("c", "2026-01-03", 1500, 5), row("b", "2026-01-04", 1200, 6)];
  assert.deepEqual(rankTimeline(rows, "a", 5, "2026-01-05").map((point) => [point.at.slice(8, 10), point.rank, point.of]), [["02", 2, 2], ["03", 3, 3], ["04", 2, 3], ["05", 2, 3]]);
  assert.deepEqual(rankTimeline(rows, "nobody", 5, "2026-01-05"), []);
  // A tie goes to the larger id, as on the leaderboard.
  assert.equal(rankTimeline([row("a", "2026-01-01", 1200, 5), row("b", "2026-01-01", 1200, 5)], "a", 5, "2026-01-01")[0].rank, 2);
});
