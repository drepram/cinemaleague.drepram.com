// End-to-end check of the statistics routes against real PostgreSQL and Redis.
// Set STATS_TEST_DATABASE_URL to a disposable database whose name ends in "_it": it is wiped.
// STATS_TEST_REDIS_URL (default redis://127.0.0.1:6379/3) is flushed.
import { playerHandle } from "../src/stats.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const databaseUrl = process.env.STATS_TEST_DATABASE_URL;
const redisUrl = process.env.STATS_TEST_REDIS_URL ?? "redis://127.0.0.1:6379/3";
const apiDirectory = fileURLToPath(new URL("..", import.meta.url));
const run = promisify(execFile);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function freePort() {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

test("statistics against real PostgreSQL and Redis", { skip: databaseUrl ? false : "STATS_TEST_DATABASE_URL is not set", timeout: 180_000 }, async (t) => {
  assert.match(new URL(databaseUrl).pathname, /_it$/, "refusing to wipe a database whose name does not end in _it");
  assert.match(new URL(redisUrl).pathname, /^\/[1-9]\d*$/, "refusing to flush Redis database 0");

  const { Pool } = (await import("pg")).default;
  const { createClient } = await import("redis");
  const { getLeaderboard, updateLeaderboardIndexes } = await import("../src/leaderboard.mjs");
  const pool = new Pool({ connectionString: databaseUrl });
  const redis = createClient({ url: redisUrl });
  await redis.connect();
  await redis.flushDb();
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, DATABASE_URL: databaseUrl, REDIS_URL: redisUrl, API_PORT: String(port), API_HOST: "127.0.0.1", BOT_API_BASE_URL: base };
  const server = spawn(process.execPath, ["src/server.mjs"], { cwd: apiDirectory, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => { log += chunk; });
  t.after(async () => {
    server.kill();
    await pool.end();
    await redis.quit();
  });
  for (let attempt = 0; ; attempt += 1) {
    if (await fetch(`${base}/health`).then((response) => response.ok, () => false)) break;
    assert.ok(attempt < 100 && server.exitCode === null, `API did not start:\n${log}`);
    await sleep(100);
  }

  let address = 0;
  /** Each read comes from a new address so the per-IP limit does not interfere. */
  async function get(path, headers = {}) {
    address += 1;
    const response = await fetch(`${base}${path}`, { headers: { "cf-connecting-ip": `10.${(address >> 8) & 255}.${address & 255}.1`, ...headers } });
    const text = await response.text();
    return { status: response.status, text, body: JSON.parse(text) };
  }
  async function ok(path) {
    const response = await get(path);
    assert.equal(response.status, 200, `${path}: ${response.text}\n${log.slice(-4000)}`);
    return response.body;
  }
  async function post(path, device, { country, body } = {}) {
    const headers = { "X-Device-ID": device, ...(country ? { "cf-ipcountry": country } : {}), ...(body ? { "Content-Type": "application/json" } : {}) };
    const response = await fetch(`${base}${path}`, { method: "POST", headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    assert.equal(response.status, 200, `${path}: ${JSON.stringify(data)}\n${log.slice(-4000)}`);
    return data;
  }

  const people = {};
  for (const [name, country] of [["alice", "FR"], ["bob", "JP"], ["carol", "FR"], ["dave", "DE"], ["bot", "JP"]]) {
    const device = randomUUID();
    const session = await post("/v1/guest/session", device, { country });
    people[name] = { id: session.playerId, device, code: country, country: { FR: "France", JP: "Japan", DE: "Germany" }[country] };
  }
  const { alice, bob, carol, dave, bot } = people;
  await pool.query("UPDATE players SET is_bot = true WHERE id = $1", [bot.id]);
  await pool.query("INSERT INTO bot_devices (country_code, player_id, device_id) VALUES ('Japan', $1, $2)", [bot.id, bot.device]);
  await pool.query("INSERT INTO google_identities (google_sub, player_id, email, display_name, avatar_url) VALUES ('sub-secret', $1, 'private@example.com', 'Private Name', 'https://example.com/private.png')", [alice.id]);

  const question = (mode, index) => ({
    mode, prompt: "Prompt", answer: "Right", options: ["No", "Right", "Never", "Nope"], answerIndex: 1,
    film: { id: index, title: `Film ${index}`, year: 1970 + index * 10, country: index < 3 ? "Italy" : "Spain", backdropPath: `/f${index}.jpg` },
  });
  const pointsFor = (answer) => (typeof answer === "number" ? 100 + Math.round((100 * (15000 - answer)) / 15000) : 0);

  /**
   * rounds: one [playerA, playerB] per round that has answers. A number is a correct answer after
   * that many milliseconds, "w" wrong, "t" a stored timeout, null no stored row at all.
   * The match is finished by the real server: the sweep, or the forfeit route.
   */
  async function play({ a = alice, b, mode = "mainstream", rounds, rated = true, forfeit = null, currentRound = 4, revealed = true, questionModes, leaveActive = false }) {
    const id = randomUUID();
    const questions = Array.from({ length: 5 }, (_, index) => question(questionModes?.[index] ?? mode, index));
    if (questionModes) {
      delete questions[4].answerIndex;
      delete questions[4].mode;
    }
    const resolved = forfeit || leaveActive ? currentRound + Number(revealed) : 5;
    const totals = [0, 1].map((side) => rounds.slice(0, resolved).reduce((sum, round) => ({ score: sum.score + pointsFor(round[side]), correct: sum.correct + Number(typeof round[side] === "number") }), { score: 0, correct: 0 }));
    const finishBySweep = !forfeit && !leaveActive;
    // Inserted with a future deadline so the sweep cannot see the match before its answers exist.
    await pool.query(
      `INSERT INTO matches (id, mode, status, player_a_id, player_b_id, country_a, country_b, questions, current_round, deadline_at, reveal_until, score_a, score_b, correct_a, correct_b, rated)
       VALUES ($1, $2, 'active', $3, $4, $5, $6, $7, $8, now() + interval '1 hour', CASE WHEN $9 THEN now() + interval '1 hour' END, $10, $11, $12, $13, $14)`,
      [id, mode, a.id, b.id, a.country, b.country, JSON.stringify(questions), currentRound, revealed, totals[0].score, totals[1].score, totals[0].correct, totals[1].correct, rated],
    );
    for (const [index, round] of rounds.entries()) {
      for (const [side, player] of [a, b].entries()) {
        const answer = round[side];
        if (answer === null) continue;
        await pool.query(
          "INSERT INTO match_answers (match_id, round_index, player_id, option_index, is_correct, points, idempotency_key) VALUES ($1, $2, $3, $4, $5, $6, $7)",
          [id, index, player.id, answer === "t" ? -1 : answer === "w" ? 0 : 1, typeof answer === "number", pointsFor(answer), `fixture:${id}:${index}:${side}`],
        );
      }
    }
    if (leaveActive) return id;
    if (forfeit) await post(`/v1/matches/${id}/forfeit`, forfeit.device, { country: forfeit.code });
    if (finishBySweep) await pool.query("UPDATE matches SET reveal_until = now() - interval '1 second', deadline_at = now() - interval '1 second' WHERE id = $1", [id]);
    for (let attempt = 0; ; attempt += 1) {
      const state = (await pool.query("SELECT status, rating_settled FROM matches WHERE id = $1", [id])).rows[0];
      if (state.status === "completed" && state.rating_settled) return id;
      assert.ok(attempt < 100, `match did not settle\n${log.slice(-4000)}`);
      await sleep(100);
    }
  }

  const m1 = await play({ b: bob, rounds: [[1500, "w"], [1500, "w"], [1500, 3000], [1500, 3000], ["w", "w"]] });
  const m2 = await play({ b: bob, forfeit: alice, currentRound: 1, rounds: [[1500, "w"], [1500, "w"]] });
  const m3 = await play({ b: bob, forfeit: bob, currentRound: 0, rounds: [["w", 1500]] });
  // Bob answered round 3 before forfeiting; that round was never revealed.
  const m4 = await play({ b: bob, forfeit: bob, currentRound: 2, revealed: false, rounds: [[3000, "w"], ["w", "w"], ["w", 1500]] });
  const m5 = await play({ b: carol, mode: "cinephile", rounds: [[1500, "w"], ["w", 1500], ["w", "w"], ["w", "w"], ["w", "w"]] });
  const m6 = await play({ b: dave, rated: false, rounds: Array.from({ length: 5 }, () => ["w", 1500]) });
  const m7 = await play({ b: bot, rounds: [["t", 3000], ["t", 3000], [6000, 3000], [null, "w"], ["w", "w"]] });
  const m8 = await play({ b: bob, mode: "mixed", questionModes: ["mainstream", "arthouse", "world", "cinephile", "world"], rounds: [["w", 1500], ["w", 1500], [1500, "w"], [1500, "w"], [1500, "w"]] });
  const active = await play({ b: dave, leaveActive: true, currentRound: 0, rounds: [[1500, "w"]] });

  // Fixed times. m4 and m5 share one, to the microsecond, to exercise the keyset tie-break.
  const times = [[m1, 60], [m2, 40], [m3, 20], [m4, 8], [m5, 8], [m6, 5], [m7, 3], [m8, 1]];
  const { rows: [{ anchor }] } = await pool.query("SELECT (date_trunc('second', now()) + interval '0.123456 seconds')::text AS anchor");
  for (const [id, days] of times) await pool.query("UPDATE matches SET completed_at = $2::timestamptz - make_interval(days => $3) WHERE id = $1", [id, anchor, days]);
  const newestFirst = [m8, m7, m6, ...[m4, m5].sort().reverse(), m3, m2, m1];

  const playerPath = `/v1/players/${alice.id}`;
  const before = (await pool.query("SELECT count(*)::int AS players, (SELECT country_code FROM players WHERE id = $1) AS country FROM players", [alice.id])).rows[0];

  await t.test("player totals reconcile with the fixtures and the rating tables", async () => {
    const stats = await ok(`${playerPath}/stats`);
    assert.deepEqual(stats.record, { matches: 7, wins: 4, draws: 1, losses: 2, forfeitsGiven: 1, forfeitsReceived: 2, unratedMatches: 1 });
    assert.deepEqual(stats.totals, { pointsFor: 2240, pointsAgainst: 1660, correct: 12, rounds: 25, timeouts: 3, avgCorrectMs: 2000, medianCorrectMs: 1500, fastestCorrectMs: 1500 });
    assert.deepEqual(stats.comebacks, { matches: 2, wins: 1, draws: 0, losses: 1 });
    for (const mode of stats.modes) {
      const filtered = await ok(`${playerPath}/stats?mode=${mode.mode}`);
      assert.deepEqual([filtered.record.matches, filtered.record.wins, filtered.record.draws, filtered.record.losses], [mode.games, mode.wins, mode.draws, mode.losses], mode.mode);
    }
    const mainstream = stats.modes.find((mode) => mode.mode === "mainstream");
    assert.equal(mainstream.rank, 1);
    assert.equal(mainstream.rankedCount, 1);
    assert.equal(stats.history, null, "no category is picked for the reader");
    const { history } = await ok(`${playerPath}/stats?mode=mainstream`);
    const ranked = await ok(`${playerPath}/stats?mode=mainstream`);
    assert.equal(ranked.rankHistory[0].points.at(-1).rank, ranked.modes.find((item) => item.mode === "mainstream").rank, "the line ends at the current rank");
    assert.ok(history.points.every((point) => typeof point.opponent.guest === "boolean" && point.opponent.handle));
    assert.equal(history.mode, "mainstream");
    assert.equal(history.start, 1200);
    assert.deepEqual(history.points.map((point) => point.matchId), [m1, m2, m3, m4, m7]);
    assert.equal(history.points.at(-1).rating, mainstream.rating);
    // One line for each category played, each ending on its current rating.
    assert.deepEqual(stats.histories.map((line) => line.mode).sort(), stats.modes.filter((mode) => mode.games).map((mode) => mode.mode).sort());
    for (const line of stats.histories) assert.equal(line.points.at(-1).rating, stats.modes.find((mode) => mode.mode === line.mode).rating, line.mode);
    assert.deepEqual((await ok(`${playerPath}/stats?mode=mainstream`)).histories, []);
    assert.equal(history.points.reduce((rating, point) => rating + point.delta, history.start), mainstream.rating);
    // m4 (win) and m5 (draw) finished at the same instant, so their ids decide the order.
    assert.deepEqual(stats.streaks, { current: { result: "win", length: 1 }, bestWin: m4 < m5 ? 2 : 1, bestUnbeaten: 3 });
    assert.equal(stats.versusExpected.matches, 7);
    assert.equal(stats.versusExpected.actual, 4.5);
    assert.equal(stats.headToHead.reduce((sum, row) => sum + row.matches, 0), 7);
    for (const list of [stats.byRound, stats.byDecade]) assert.equal(list.reduce((sum, row) => sum + row.answered, 0), 25);
    // One legacy round in m8 has no question mode on a mixed match, so it has no question type.
    assert.equal(stats.byQuestionType.reduce((sum, row) => sum + row.answered, 0), 24);
    assert.equal(stats.byFilmCountry.reduce((sum, row) => sum + row.answered, 0), 25);
    assert.equal(stats.highlights.find((item) => item.kind === "fastest-answer").value, 1500);
    assert.equal(stats.activity.reduce((sum, day) => sum + day.matches, 0), 7);
    assert.equal(stats.player.country.code, "FR");
  });

  await t.test("match history can be searched, filtered and ordered", async () => {
    const all = await ok(`${playerPath}/matches?limit=100`);
    assert.equal(all.total, all.matches.length);
    const only = async (query, keep) => {
      const page = await ok(`${playerPath}/matches?limit=100&${query}`);
      assert.deepEqual(page.matches.map((match) => match.id), all.matches.filter(keep).map((match) => match.id), query);
      assert.equal(page.total, page.matches.length, query);
      return page.matches.length;
    };
    let results = 0;
    for (const result of ["win", "draw", "loss"]) results += await only(`result=${result}`, (match) => match.result === result);
    assert.equal(results, all.total, "every match has exactly one result, forfeits included");
    await only("type=ranked", (match) => match.rated);
    await only("type=unrated", (match) => !match.rated);
    await only("forfeit=any", (match) => match.forfeit !== null);
    const { handle, country } = all.matches[0].opponent;
    assert.ok(await only(`q=${encodeURIComponent(handle.toUpperCase())}`, (match) => match.opponent.handle === handle));
    assert.ok((await ok(`${playerPath}/matches?q=${encodeURIComponent(country.name.slice(0, 4))}`)).total > 0);
    const film = (await ok(`${playerPath}/matches/${all.matches.find((match) => !match.forfeit).id}`)).rounds[0].filmTitle;
    assert.ok((await ok(`${playerPath}/matches?q=${encodeURIComponent(film)}`)).total > 0, "a film asked about is found");
    for (const nothing of ["zzzzzz", "%", "_"]) assert.equal((await ok(`${playerPath}/matches?q=${encodeURIComponent(nothing)}`)).total, 0, nothing);

    // Oldest first pages through the same matches backwards.
    const seen = [];
    for (let number = 1; seen.length < all.total; number += 1) {
      const page = await ok(`${playerPath}/matches?sort=oldest&limit=3&page=${number}`);
      assert.deepEqual([page.total, page.page, page.pageSize], [all.total, number, 3]);
      seen.push(...page.matches.map((match) => match.id));
    }
    assert.deepEqual(seen, all.matches.map((match) => match.id).reverse());

    for (const bad of ["result=none", "type=x", "forfeit=x", "sort=x", `q=${"x".repeat(41)}`]) assert.equal((await get(`${playerPath}/matches?${bad}`)).status, 400, bad);
    const countryPage = await ok("/v1/countries/FR/matches?result=win&q=a");
    assert.equal(typeof countryPage.total, "number");
  });

  await t.test("the match limit keeps the newest matches, oldest first", async () => {
    const { loadMatches, playerSubject } = await import("../src/stats.mjs");
    const filters = { mode: "all", range: "all" };
    const all = await loadMatches(pool, playerSubject, alice.id, filters);
    const newest = await loadMatches(pool, playerSubject, alice.id, filters, 3);
    assert.ok(all.length > 3);
    assert.deepEqual(newest.map((match) => match.id), all.slice(-3).map((match) => match.id));
  });

  await t.test("mode and range filters", async () => {
    const week = await ok(`${playerPath}/stats?range=7d`);
    assert.deepEqual([week.record.matches, week.record.wins, week.record.losses, week.record.unratedMatches], [2, 1, 1, 1]);
    assert.equal((await ok(`${playerPath}/stats?range=30d`)).record.matches, 5);
    assert.equal((await ok(`${playerPath}/stats?range=90d`)).record.matches, 7);
    const cinephile = await ok(`${playerPath}/stats?mode=cinephile`);
    assert.deepEqual([cinephile.record.matches, cinephile.record.draws, cinephile.totals.rounds], [1, 1, 5]);
    const empty = await ok(`${playerPath}/stats?mode=deep-cuts`);
    assert.equal(empty.record.matches, 0);
    assert.deepEqual(empty.history, { mode: "deep-cuts", start: 1200, points: [], peak: null, low: null });
    assert.equal(empty.totals.avgCorrectMs, null);
    assert.deepEqual((await ok(`${playerPath}/matches?range=7d`)).matches.map((match) => match.id), [m8, m7, m6]);
    assert.deepEqual((await ok(`${playerPath}/matches?mode=cinephile`)).matches.map((match) => match.id), [m5]);
    assert.deepEqual((await ok(`${playerPath}/matches?opponent=de`)).matches.map((match) => match.id), [m6]);
  });

  await t.test("pages visit every match once, including friendlies and equal times", async () => {
    for (const limit of [1, 3, 4, 100]) {
      const seen = [];
      for (let number = 1; number <= Math.ceil(newestFirst.length / limit); number += 1) {
        const page = await ok(`${playerPath}/matches?limit=${limit}&page=${number}`);
        assert.ok(page.matches.length <= limit);
        seen.push(...page.matches.map((match) => match.id));
      }
      assert.deepEqual(seen, newestFirst, `limit ${limit}`);
      assert.deepEqual((await ok(`${playerPath}/matches?limit=${limit}&page=1000`)).matches, []);
    }
    const all = (await ok(`${playerPath}/matches`)).matches;
    const byId = new Map(all.map((match) => [match.id, match]));
    assert.deepEqual([byId.get(m2).result, byId.get(m2).forfeit, byId.get(m2).score.player > byId.get(m2).score.opponent], ["loss", "self", true]);
    assert.deepEqual([byId.get(m3).result, byId.get(m3).forfeit], ["win", "opponent"]);
    assert.equal(byId.get(m6).rated, false);
    assert.equal(byId.get(m6).ratingDelta, null);
    assert.equal("isBot" in byId.get(m7).opponent, false, "nothing tells a bot from a guest");
    assert.ok(!byId.has(active));
  });

  await t.test("match detail hides unresolved rounds, active matches and other people's matches", async () => {
    const hidden = await ok(`${playerPath}/matches/${m4}`);
    assert.equal(hidden.rounds.length, 2);
    assert.ok(!JSON.stringify(hidden).includes("Film 2"));
    const timeouts = await ok(`${playerPath}/matches/${m7}`);
    assert.deepEqual(timeouts.rounds.map((round) => round.player.optionIndex), [-1, -1, 1, -1, 0]);
    const mixed = await ok(`${playerPath}/matches/${m8}`);
    assert.deepEqual([mixed.rounds[4].mode, mixed.rounds[4].answerIndex], ["mixed", 1]);
    assert.equal((await ok(`${playerPath}/matches/${m6}`)).rounds.length, 5);
    for (const path of [`${playerPath}/matches/${active}`, `/v1/players/${carol.id}/matches/${m1}`, `${playerPath}/matches/${randomUUID()}`]) {
      assert.equal((await get(path)).status, 404, path);
    }
  });

  await t.test("country figures exclude domestic and friendly matches and match country_ratings", async () => {
    const france = await ok("/v1/countries/fr/stats");
    assert.deepEqual(france.record, { matches: 6, wins: 4, draws: 0, losses: 2, pointsFor: 2050, pointsAgainst: 1470, activePlayers: 1 });
    assert.deepEqual(france.form, ["win", "loss", "win", "win", "loss", "win"]);
    for (const mode of france.modes) {
      const filtered = await ok(`/v1/countries/FR/stats?mode=${mode.mode}`);
      assert.deepEqual([filtered.record.matches, filtered.record.wins, filtered.record.draws, filtered.record.losses], [mode.games, mode.wins, mode.draws, mode.losses], mode.mode);
    }
    assert.deepEqual(france.headToHead.map((row) => [row.opponent.code, row.matches, row.distinctPlayers]), [["JP", 6, 1]]);
    assert.deepEqual([france.history, france.topPlayers.players], [null, []]);
    assert.ok(france.topPlayers.leaders.every((leader) => leader.player.id === alice.id && leader.rank === 1));
    const chosen = await ok("/v1/countries/FR/stats?mode=mainstream");
    assert.equal(chosen.rankHistory[0].points.at(-1).rank, chosen.modes.find((item) => item.mode === "mainstream").rank);
    assert.deepEqual(chosen.topPlayers.players.map((entry) => entry.player.id), [alice.id]);
    // A ranking names a player only with 5 games in the category, so contributors count just those categories.
    const eligible = france.modes.filter((mode) => mode.games >= 5);
    assert.equal(france.contributors.length, eligible.length ? 1 : 0);
    assert.equal(france.contributors[0]?.matches ?? 0, eligible.reduce((sum, mode) => sum + mode.games, 0));
    // Guests are never named on a ranking, however many games they have.
    assert.deepEqual((await ok("/v1/countries/JP/stats")).contributors, []);
    const mainstream = france.modes.find((mode) => mode.mode === "mainstream");
    assert.equal(chosen.history.points.at(-1).rating, mainstream.rating);
    for (const item of france.byQuestionType) assert.ok(item.globalAnswered >= item.answered * 2 - 1 && item.globalCorrect >= item.correct);
    const japan = await ok("/v1/countries/JP/stats");
    assert.equal(japan.headToHead[0].distinctPlayers, 2);
    assert.deepEqual([japan.record.wins, japan.record.losses], [2, 4]);
    assert.deepEqual([japan.topPlayers.players, japan.topPlayers.leaders], [[], []]);
    const page = await ok("/v1/countries/FR/matches?limit=4");
    const rest = await ok("/v1/countries/FR/matches?limit=4&page=2");
    assert.deepEqual([...page.matches, ...rest.matches].map((match) => match.id), [m8, m7, m4, m3, m2, m1]);
    assert.equal(rest.total, 6);
    assert.equal((await ok("/v1/countries/FR/matches?opponent=DE")).matches.length, 0);
    assert.equal((await ok("/v1/countries/IS/stats")).record.matches, 0);
  });

  await t.test("routes are read-only, private data stays private, and bad input is never a 500", async () => {
    const paths = [`${playerPath}/stats`, `${playerPath}/matches`, `${playerPath}/matches/${m1}`, "/v1/countries/FR/stats", "/v1/countries/FR/matches"];
    for (const path of paths) {
      const response = await get(path, { "cf-ipcountry": "US" });
      assert.equal(response.status, 200);
      for (const secret of ["private@example.com", "Private Name", "private.png", "sub-secret", alice.device, sha256(alice.device), "last_seen", "lastSeen"]) assert.ok(!response.text.includes(secret), `${path} leaked ${secret}`);
    }
    const after = (await pool.query("SELECT count(*)::int AS players, (SELECT country_code FROM players WHERE id = $1) AS country FROM players", [alice.id])).rows[0];
    assert.deepEqual(after, before);
    const bad = [
      ["/v1/players/abc/stats", 400], [`/v1/players/${randomUUID()}/stats`, 404], [`/v1/players/${randomUUID()}/matches`, 404],
      [`${playerPath}/stats?mode=x`, 400], [`${playerPath}/stats?range=x`, 400], [`${playerPath}/matches?limit=0`, 400],
      [`${playerPath}/matches?page=%00`, 400], [`${playerPath}/matches?opponent=%00`, 400], [`${playerPath}/matches?mode=a&mode=b`, 400],
      [`${playerPath}/matches/xyz`, 400], ["/v1/countries/zzz/stats", 400], ["/v1/countries/QQ/matches", 404],
    ];
    for (const [path, status] of bad) assert.equal((await get(path)).status, status, path);
  });

  await t.test("rotating device IDs does not get past the per-address limit", async () => {
    const statuses = [];
    for (let index = 0; index < 80; index += 1) {
      const response = await fetch(`${base}/v1/countries/FR/matches?limit=1`, { headers: { "X-Device-ID": randomUUID(), "cf-connecting-ip": "203.0.113.9" } });
      await response.arrayBuffer();
      statuses.push(response.status);
    }
    assert.equal(statuses[0], 200);
    assert.ok(statuses.includes(429));
    const anonymous = await fetch(`${base}/v1/countries/FR/matches?limit=1`);
    assert.equal(anonymous.status, 200);
  });

  await t.test("every timed-out round is stored, also when the round number repeats across matches", async () => {
    const stored = [];
    for (let repeat = 0; repeat < 2; repeat += 1) {
      const id = await play({ a: carol, b: dave, rated: false, leaveActive: true, currentRound: 0, revealed: false, rounds: [] });
      await pool.query("UPDATE matches SET deadline_at = now() - interval '1 second' WHERE id = $1", [id]);
      for (let attempt = 0; ; attempt += 1) {
        const { rows } = await pool.query("SELECT reveal_until FROM matches WHERE id = $1", [id]);
        if (rows[0].reveal_until) break;
        assert.ok(attempt < 100, "round was not resolved");
        await sleep(100);
      }
      stored.push((await pool.query("SELECT count(*)::int AS count FROM match_answers WHERE match_id = $1 AND option_index = -1", [id])).rows[0].count);
      await post(`/v1/matches/${id}/forfeit`, dave.device, { country: "DE" });
    }
    assert.deepEqual(stored, [2, 2]);
  });

  await t.test("bots keep their own country through sessions, matchmaking, seeding and repair", async () => {
    await redis.set("tmdb:catalog:v4", JSON.stringify({ films: Array.from({ length: 12 }, (_, id) => ({ id, title: `T${id}`, year: 1950 + id * 5, director: `D${id}`, country: `C${id}`, backdropPath: "/x.jpg", voteCount: id })) }));
    // The bot calls from the server itself, without a country header.
    assert.equal((await post("/v1/guest/session", bot.device)).countryCode, "Japan");
    await post("/v1/matches/queue", bot.device, { body: { mode: "world" } });
    const paired = await post("/v1/matches/queue", carol.device, { country: "FR", body: { mode: "world" } });
    assert.equal(paired.status, "matched");
    const snapshot = (await pool.query("SELECT country_a, country_b FROM matches WHERE id = $1", [paired.matchId])).rows[0];
    assert.deepEqual(snapshot, { country_a: "France", country_b: "Japan" });
    await post(`/v1/matches/${paired.matchId}/forfeit`, carol.device, { country: "FR" });
    // A match stored before the fix has the wrong bot country; a rematch must not copy it.
    await pool.query("UPDATE matches SET country_b = 'Indonesia' WHERE id = $1", [paired.matchId]);
    const rematch = await post(`/v1/matches/${paired.matchId}/rematch`, carol.device, { country: "FR", body: { mode: "world" } });
    assert.equal(rematch.status, "matched");
    assert.deepEqual((await pool.query("SELECT country_a, country_b FROM matches WHERE id = $1", [rematch.matchId])).rows[0], { country_a: "France", country_b: "Japan" });
    await post(`/v1/matches/${rematch.matchId}/forfeit`, carol.device, { country: "FR" });
    await pool.query("UPDATE matches SET country_b = 'Japan' WHERE id = $1", [paired.matchId]);

    // Signed-in players: a person follows the request address, a bot does not.
    for (const [player, expected] of [[alice, "Spain"], [bot, "Japan"]]) {
      const token = randomUUID();
      if (player === bot) await pool.query("INSERT INTO google_identities (google_sub, player_id, email) VALUES ('sub-bot', $1, 'bot@example.com')", [bot.id]);
      await pool.query("INSERT INTO auth_sessions (token_hash, player_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')", [sha256(token), player.id]);
      const response = await fetch(`${base}/v1/me`, { headers: { "X-Device-ID": player.device, "cf-ipcountry": "ES", cookie: `cinema_league_session=${token}` } });
      const me = await response.json();
      assert.deepEqual([me.identity, me.countryCode], ["google", expected]);
    }

    // A human who is not a bot still follows the request address.
    assert.equal((await post("/v1/guest/session", dave.device, { country: "IT" })).countryCode, "Italy");

    await run(process.execPath, ["scripts/seed-bots.mjs"], { cwd: apiDirectory, env });
    const wrong = "SELECT count(*)::int AS count FROM bot_devices b JOIN players p ON p.id = b.player_id WHERE p.country_code <> b.country_code OR NOT p.is_bot";
    assert.equal((await pool.query(wrong)).rows[0].count, 0);
    assert.equal((await pool.query("SELECT count(*)::int AS count FROM bot_devices")).rows[0].count, 22);

    await pool.query("UPDATE players SET country_code = 'Indonesia' WHERE is_bot");
    const schema = await readFile(new URL("../db/schema.sql", import.meta.url), "utf8");
    await pool.query(schema);
    await pool.query(schema);
    assert.equal((await pool.query(wrong)).rows[0].count, 0);
  });

  await t.test("a rating update drops the board, and the next read rebuilds it in full", async () => {
    const key = "leaderboard:v3:countries:mainstream";
    const france = { scope: "countries", mode: "mainstream", subjectId: "France", rating: 1999 };
    const read = () => getLeaderboard(redis, pool, { mode: "mainstream", scope: "countries", limit: 10 });
    await redis.del(key);
    await updateLeaderboardIndexes(redis, [france]);
    assert.equal(await redis.exists(key), 0);
    const board = await read();
    assert.ok(board.entries.length >= 2);
    await updateLeaderboardIndexes(redis, [france]);
    assert.equal(await redis.exists(key), 0);
    assert.deepEqual(await read(), board, "ratings come from PostgreSQL, not from the update");
  });

  await t.test("rebuilding country ratings keeps forfeits as losses", async () => {
    const read = async () => (await pool.query("SELECT country_code, mode, rating, games, wins, draws, losses FROM country_ratings WHERE games > 0 ORDER BY 1, 2")).rows;
    // Live ratings settle in completion order. Reverse the creation order so that using it would show.
    await pool.query("UPDATE matches SET created_at = now() - (completed_at - timestamptz '2000-01-01') WHERE completed_at IS NOT NULL");
    const expected = await read();
    await run(process.execPath, ["scripts/rebuild-country-ratings.mjs"], { cwd: apiDirectory, env });
    assert.deepEqual(await read(), expected);
  });

  await t.test("usernames belong to signed-in players and only they are on the player board", async () => {
    const tokens = {};
    for (const player of [alice, carol]) {
      tokens[player.id] = randomUUID();
      await pool.query("INSERT INTO auth_sessions (token_hash, player_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')", [createHash("sha256").update(tokens[player.id]).digest("hex"), player.id]);
    }
    await pool.query("INSERT INTO google_identities (google_sub, player_id, email) VALUES ('sub-carol', $1, 'carol@example.com')", [carol.id]);
    const rename = async (player, username, signedIn = true) => {
      const headers = { "X-Device-ID": player.device, "Content-Type": "application/json", ...(signedIn ? { cookie: `cinema_league_session=${tokens[player.id]}` } : {}) };
      const response = await fetch(`${base}/v1/me/username`, { method: "PATCH", headers, body: JSON.stringify({ username }) });
      return [response.status, await response.json()];
    };

    assert.equal((await rename(dave, "dave_one", false))[0], 401);
    for (const bad of ["ab", "1abc", "with space", "x".repeat(21), null]) assert.equal((await rename(alice, bad))[0], 400, String(bad));
    assert.equal((await rename(alice, "Admin"))[0], 409);
    assert.equal((await rename(alice, "Alice_R"))[0], 200);
    assert.equal((await rename(carol, "alice_r"))[0], 409, "names are unique whatever the capitals");
    assert.equal((await rename(alice, "alice_again"))[0], 429);
    assert.deepEqual([(await rename(alice, "ALICE_r"))[0], (await rename(alice, "ALICE_r"))[1].username], [200, "ALICE_r"]);

    await pool.query("UPDATE player_ratings SET games = 5, rating = 1500 WHERE mode = 'mixed' AND player_id = ANY($1)", [[alice.id, bob.id, bot.id]]);
    await pool.query("UPDATE player_ratings SET games = 4, rating = 1600 WHERE mode = 'mixed' AND player_id = $1", [carol.id]);
    const board = await ok(`/v1/leaderboard/players?mode=mixed&player=${alice.id}`);
    assert.deepEqual(board.entries.map((entry) => entry.player.handle), ["ALICE_r"], "guests, bots and players under 5 games are left out");
    assert.deepEqual([board.total, board.you.rank], [1, 1]);
    assert.equal((await ok(`/v1/leaderboard/players?mode=mixed&player=${bob.id}`)).you, null);
    assert.equal((await get("/v1/leaderboard/players?page=0")).status, 400);
    assert.equal((await get(`/v1/leaderboard/players?q=${"x".repeat(41)}`)).status, 400);
    assert.equal((await get("/v1/leaderboard/players?country=zzz")).status, 400);

    // Bob signs in without choosing a name, so he is found by his generated handle.
    await pool.query("INSERT INTO google_identities (google_sub, player_id, email) VALUES ('sub-bob', $1, 'bob@example.com')", [bob.id]);
    await pool.query("UPDATE player_ratings SET rating = 1400 WHERE mode = 'mixed' AND player_id = $1", [bob.id]);
    const find = async (query) => {
      const result = await ok(`/v1/leaderboard/players?mode=mixed&${query}`);
      return [result.entries.map((entry) => [entry.rank, entry.player.id]), result.total, result.players];
    };
    assert.deepEqual(await find("q=alice"), [[[1, alice.id]], 1, 2]);
    assert.deepEqual(await find(`q=${encodeURIComponent(playerHandle(bob.id).slice(2, 9).toUpperCase())}`), [[[2, bob.id]], 1, 2], "a search keeps the real rank");
    assert.deepEqual(await find("q=%25"), [[], 0, 2], "wildcards are plain characters");
    assert.deepEqual(await find("country=jp"), [[[1, bob.id]], 1, 1], "ranks count within the chosen country");
    assert.deepEqual(await find("page=2"), [[], 2, 2]);
    assert.deepEqual((await ok("/v1/leaderboard/players?mode=mixed")).countries.map((item) => [item.code, item.players]), [["ID", 1], ["JP", 1]]);

    await redis.flushDb(); // Statistics are cached for 20 seconds, so a new name can take that long to show.
    const stats = await get(`/v1/players/${alice.id}/stats?mode=mixed`);
    assert.deepEqual([stats.body.player.handle, stats.body.player.signedIn], ["ALICE_r", true]);
    assert.doesNotMatch(stats.text + JSON.stringify(board), /@example\.com|sub-carol|sub-secret/);
    assert.equal((await ok(`/v1/players/${dave.id}/stats?mode=mixed`)).modes.find((mode) => mode.mode === "mixed").rank, null, "a guest has no rank");
  });

  await t.test("streaks come from rated matches, in completion order and UTC days", async () => {
    // Do not let the day change between writing the fixtures and reading them.
    const untilMidnight = 86_400_000 - (Date.now() % 86_400_000);
    if (untilMidnight < 30_000) await sleep(untilMidnight + 1000);
    const fresh = async (country, name) => {
      const device = randomUUID();
      const session = await post("/v1/guest/session", device, { country });
      return { id: session.playerId, device, code: country, country: name };
    };
    const erin = await fresh("FR", "France");
    const frank = await fresh("JP", "Japan");
    const path = `/v1/players/${erin.id}/streaks`;
    const utcDay = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);

    const empty = await ok(path);
    assert.deepEqual([empty.day.current, empty.day.best, empty.day.playedToday, empty.wins, empty.answers], [0, 0, false, { current: 0, best: 0 }, { current: 0, best: 0 }]);
    assert.deepEqual(empty.day.days, Array.from({ length: 14 }, (_, index) => ({ day: utcDay(13 - index), matches: 0 })));

    /** Finishes a match and moves it to a time of the UTC day `ago` days back. */
    const at = async (ago, time, options) => {
      const id = await play({ a: erin, b: frank, ...options });
      await pool.query("UPDATE matches SET completed_at = $2::timestamptz WHERE id = $1", [id, `${utcDay(ago)}T${time}Z`]);
    };
    const all = (result) => Array.from({ length: 5 }, () => result);
    const win = [1500, "w"];
    const loss = ["w", 1500];
    // Created newest first, so creation order would give different answers.
    // Yesterday: erin forfeits after one revealed correct round; the unrevealed wrong one is ignored.
    await at(1, "00:00:00", { forfeit: erin, currentRound: 1, revealed: false, rounds: [win, loss] });
    // Two days ago, just before midnight: ends in two correct answers.
    await at(2, "23:59:59.999999", { rounds: [loss, loss, loss, win, win] });
    await at(3, "12:00:00", { rounds: all(win) });
    // A gap on days 4 and 5, then an older two-day run.
    await at(6, "12:00:00", { rounds: all(win) });
    await at(7, "12:00:00", { rounds: all(win) });
    // Unrated: neither a day, a result nor an answer.
    await at(0, "00:00:00", { rated: false, rounds: all(loss) });
    await redis.flushDb();

    const yesterdayForfeit = await get(path);
    assert.equal(yesterdayForfeit.status, 200);
    const { day, wins, answers } = yesterdayForfeit.body;
    // Yesterday only holds a forfeit, so the run ending two days ago is over.
    assert.deepEqual([day.current, day.best, day.playedToday], [0, 2, false]);
    assert.deepEqual(day.days.slice(-8).map((item) => item.matches), [1, 1, 0, 0, 1, 1, 0, 0]);
    // Day 7, 6 and 3 are wins, day 2 is a loss on points, yesterday a forfeit.
    assert.deepEqual(wins, { current: 0, best: 3 });
    assert.deepEqual(answers, { current: 3, best: 15 });
    assert.deepEqual(Object.keys(yesterdayForfeit.body), ["day", "wins", "answers"]);
    for (const secret of [erin.device, sha256(erin.device), frank.device]) assert.ok(!yesterdayForfeit.text.includes(secret));

    // A win yesterday (the opponent forfeits) keeps the run alive through today.
    await at(1, "10:00:00", { forfeit: frank, currentRound: 0, rounds: [win] });
    await redis.flushDb();
    const alive = await ok(path);
    assert.deepEqual([alive.day.current, alive.day.best, alive.day.playedToday, alive.wins.current, alive.answers.current], [3, 3, false, 1, 4]);
    assert.equal(alive.day.resetsAt, new Date(Date.parse(`${utcDay(0)}T00:00:00Z`) + 86_400_000).toISOString());

    // The other side of the same matches.
    const other = await ok(`/v1/players/${frank.id}/streaks`);
    assert.deepEqual([other.wins, other.day.playedToday], [{ current: 0, best: 2 }, false]);

    assert.equal((await get("/v1/players/abc/streaks")).status, 400);
    assert.equal((await get(`/v1/players/${randomUUID()}/streaks`)).status, 404);
  });
});
