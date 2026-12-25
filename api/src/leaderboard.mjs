import { MIN_LEADERBOARD_GAMES } from "./rating-policy.mjs";

const BOARD_TTL_SECONDS = 60;
const EMPTY_TTL_SECONDS = 30;
const boardKey = (scope, mode) => `leaderboard:v3:${scope}:${mode}`;
const emptyKey = (scope, mode) => `leaderboard:v3:empty:${scope}:${mode}`;
// Counts rating updates, so a rebuild can tell that its database read is already out of date.
const generationKey = (scope, mode) => `leaderboard:v3:generation:${scope}:${mode}`;
const keysFor = (scope, mode) => [boardKey(scope, mode), emptyKey(scope, mode), generationKey(scope, mode)];

// Drops the board and counts the update in one step, so a rebuild in progress cannot put old ratings back.
export const UPDATE_SCRIPT = `
redis.call('INCR', KEYS[3])
redis.call('EXPIRE', KEYS[3], 3600)
redis.call('DEL', KEYS[1], KEYS[2])
return 1
`;

// ARGV: expected generation, TTL, force flag, then score/member pairs.
export const REBUILD_SCRIPT = `
if ARGV[3] ~= '1' and (redis.call('GET', KEYS[3]) or '0') ~= ARGV[1] then
  return 0
end
redis.call('DEL', KEYS[1])
if #ARGV > 3 then
  for first = 4, #ARGV, 2000 do
    redis.call('ZADD', KEYS[1], unpack(ARGV, first, math.min(first + 1999, #ARGV)))
  end
  redis.call('EXPIRE', KEYS[1], ARGV[2])
  redis.call('DEL', KEYS[2])
else
  redis.call('SET', KEYS[2], '1', 'EX', math.min(${EMPTY_TTL_SECONDS}, tonumber(ARGV[2])))
end
return 1
`;

async function rebuild(redis, pool, scope, mode) {
  const minGames = scope === "players" ? MIN_LEADERBOARD_GAMES : 1;
  const keys = keysFor(scope, mode);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const generation = (await redis.get(keys[2])) ?? "0";
    const rows = scope === "countries"
      ? (await pool.query("SELECT country_code AS member, rating FROM country_ratings WHERE mode = $1 AND games >= $2 ORDER BY rating DESC LIMIT 10000", [mode, minGames])).rows
      : (await pool.query("SELECT r.player_id::text AS member, r.rating FROM player_ratings r JOIN players p ON p.id = r.player_id WHERE r.mode = $1 AND r.games >= $2 AND p.is_bot = false ORDER BY r.rating DESC LIMIT 10000", [mode, minGames])).rows;
    // If ratings keep changing, publish the last read briefly rather than serving nothing.
    const force = attempt === 3;
    const written = await redis.eval(REBUILD_SCRIPT, {
      keys,
      arguments: [generation, String(force ? 5 : BOARD_TTL_SECONDS), force ? "1" : "0", ...rows.flatMap((row) => [String(row.rating), row.member])],
    });
    if (Number(written) === 1) return;
  }
}

/** Drops each changed board, so the next read rebuilds the full list from PostgreSQL. */
export async function updateLeaderboardIndexes(redis, updates) {
  for (const { scope, mode } of updates) {
    await redis.eval(UPDATE_SCRIPT, { keys: keysFor(scope, mode), arguments: [] });
  }
}

export async function getLeaderboard(redis, pool, { mode, scope, limit, country = null }) {
  const key = boardKey(scope, mode);
  if (await redis.zCard(key) === 0 && !(await redis.exists(emptyKey(scope, mode)))) await rebuild(redis, pool, scope, mode);
  // ZREVRANGE WITHSCORES works on Redis 6.0, before ZRANGE REV was added.
  const raw = await redis.sendCommand(["ZREVRANGE", key, "0", String(limit - 1), "WITHSCORES"]);
  const ranked = [];
  for (let index = 0; index < raw.length; index += 2) ranked.push({ value: raw[index], score: Number(raw[index + 1]) });
  if (!ranked.length) return { mode, scope, entries: [] };

  // A country below the visible places is returned as well, with where it really stands.
  let own = null;
  if (scope === "countries" && country && !ranked.some((entry) => entry.value === country)) {
    const position = await redis.sendCommand(["ZREVRANK", key, country]);
    if (position !== null) {
      const row = (await pool.query("SELECT rating, games, wins, draws, losses FROM country_ratings WHERE mode = $1 AND country_code = $2 AND games >= 1", [mode, country])).rows[0];
      if (row) own = { rank: Number(position) + 1, id: country, country, rating: row.rating, games: row.games, wins: row.wins, draws: row.draws, losses: row.losses };
    }
  }

  const members = ranked.map((entry) => entry.value);
  const minGames = scope === "players" ? MIN_LEADERBOARD_GAMES : 1;
  const rows = scope === "countries"
    ? (await pool.query("SELECT country_code AS member, rating, games, wins, draws, losses FROM country_ratings WHERE mode = $1 AND country_code = ANY($2::text[]) AND games >= $3", [mode, members, minGames])).rows
    : (await pool.query("SELECT r.player_id::text AS member, r.rating, r.games, r.wins, r.draws, r.losses, p.country_code FROM player_ratings r JOIN players p ON p.id = r.player_id WHERE r.mode = $1 AND r.player_id::text = ANY($2::text[]) AND r.games >= $3 AND p.is_bot = false", [mode, members, minGames])).rows;
  const byMember = new Map(rows.map((row) => [row.member, row]));
  const entries = ranked.flatMap((entry, index) => {
    const row = byMember.get(entry.value);
    if (!row) return [];
    return [{ rank: index + 1, id: entry.value, country: row.country_code ?? entry.value, rating: Number(entry.score), games: row.games, wins: row.wins, draws: row.draws, losses: row.losses }];
  });
  return own ? { mode, scope, entries, own } : { mode, scope, entries };
}
