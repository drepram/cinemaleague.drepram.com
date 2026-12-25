import { MIN_LEADERBOARD_GAMES } from "./rating-policy.mjs";

export const USERNAME_CHANGE_DAYS = 30;
export const LEADERBOARD_PAGE = 25;
const MAX_PAGE = 400;
const MAX_SEARCH = 40;
const USERNAME = /^[A-Za-z][A-Za-z0-9_]{2,19}$/;
const RESERVED = new Set(["admin", "administrator", "api", "bot", "cinemaleague", "cinema_league", "drepram", "moderator", "mod", "official", "staff", "support", "system", "null", "undefined", "you"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fail(statusCode, code, message) {
  return Object.assign(new Error(message), { statusCode, code });
}

export function readUsername(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (!USERNAME.test(name)) throw fail(400, "invalid_username", "Use 3 to 20 letters, numbers or underscores, starting with a letter.");
  if (RESERVED.has(name.toLowerCase())) throw fail(409, "username_taken", "That username is not available.");
  return name;
}

/** When a username may next be changed, or null if it may be changed now. */
export function nextUsernameChange(changedAt, now = Date.now()) {
  if (!changedAt) return null;
  const next = new Date(changedAt).getTime() + USERNAME_CHANGE_DAYS * 86_400_000;
  return next > now ? new Date(next).toISOString() : null;
}

export async function getAccount(pool, playerId) {
  const row = (await pool.query("SELECT username, username_changed_at FROM players WHERE id = $1", [playerId])).rows[0];
  return { username: row?.username ?? null, usernameChangeAt: nextUsernameChange(row?.username_changed_at) };
}

export async function setUsername(pool, player, value) {
  if (player.identity !== "google") throw fail(401, "sign_in_required", "Sign in to choose a username.");
  const name = readUsername(value);
  const current = await getAccount(pool, player.id);
  if (current.username === name) return current;
  // Changing only the capitals is not a new name, so it is always allowed and does not restart the wait.
  const recase = current.username?.toLowerCase() === name.toLowerCase();
  if (current.usernameChangeAt && !recase) throw fail(429, "username_cooldown", `You can change your username once every ${USERNAME_CHANGE_DAYS} days.`);
  try {
    await pool.query(
      `UPDATE players SET username = $2, username_changed_at = CASE WHEN $3 THEN username_changed_at ELSE now() END WHERE id = $1`,
      [player.id, name, recase],
    );
  } catch (error) {
    if (error.code === "23505") throw fail(409, "username_taken", "That username is not available.");
    throw error;
  }
  return getAccount(pool, player.id);
}

// Signed-in humans with enough games. The order matches the rank shown on profiles.
const ranked = `FROM player_ratings r
  JOIN players p ON p.id = r.player_id
  WHERE r.mode = $1 AND r.games >= $2 AND NOT p.is_bot
    AND EXISTS (SELECT 1 FROM google_identities g WHERE g.player_id = p.id)`;

/**
 * One page of the public player leaderboard. `country` narrows the board, and ranks count within it.
 * `search` only hides rows, so a found player keeps their real place.
 */
export async function getPlayerBoard(db, { mode, page = 1, search = "", country = null, playerId, toRef, toCountry, handleOf }) {
  const number = Number(page);
  if (!Number.isInteger(number) || number < 1 || number > MAX_PAGE) throw fail(400, "invalid_page", `Page must be a whole number from 1 to ${MAX_PAGE}.`);
  if (typeof search !== "string" || search.trim().length > MAX_SEARCH) throw fail(400, "invalid_search", `Search with at most ${MAX_SEARCH} characters.`);
  if (playerId !== undefined && !UUID.test(String(playerId))) throw fail(400, "invalid_player", "Unknown player.");
  const needle = search.trim().toLowerCase();

  const values = [mode, MIN_LEADERBOARD_GAMES, country];
  const board = `WITH board AS (
      SELECT r.player_id, r.rating, r.games, r.wins, r.draws, r.losses, p.country_code, p.username,
        row_number() OVER (ORDER BY r.rating DESC, r.player_id DESC)::int AS rank
      ${ranked} AND ($3::text IS NULL OR p.country_code = $3))`;

  // Generated handles are not stored, so players without a username are matched here.
  let handleMatches = [];
  if (needle) {
    const unnamed = await db.query(`${board} SELECT player_id FROM board WHERE username IS NULL`, values);
    handleMatches = unnamed.rows.map((row) => row.player_id).filter((id) => handleOf(id).toLowerCase().includes(needle));
  }
  const matching = needle ? `WHERE strpos(lower(username), $4) > 0 OR player_id = ANY($5::uuid[])` : "";
  const searchValues = needle ? [...values, needle, handleMatches] : values;
  const next = searchValues.length + 1;

  // One after another: the caller passes a single connection.
  const counts = await db.query(`${board} SELECT count(*)::int AS players, (SELECT count(*)::int FROM board ${matching}) AS total FROM board`, searchValues);
  const rows = await db.query(`${board} SELECT * FROM board ${matching} ORDER BY rank LIMIT $${next} OFFSET $${next + 1}`, [...searchValues, LEADERBOARD_PAGE, (number - 1) * LEADERBOARD_PAGE]);
  const own = playerId ? await db.query(`${board} SELECT * FROM board WHERE player_id = $4`, [...values, playerId]) : null;
  const countries = await db.query(`SELECT p.country_code AS name, count(*)::int AS players ${ranked} GROUP BY p.country_code`, [mode, MIN_LEADERBOARD_GAMES]);
  const entry = (row) => ({ rank: row.rank, player: toRef(row), rating: row.rating, matches: row.games, wins: row.wins, draws: row.draws, losses: row.losses });
  return {
    mode,
    minGames: MIN_LEADERBOARD_GAMES,
    players: counts.rows[0].players,
    total: counts.rows[0].total,
    page: number,
    pageSize: LEADERBOARD_PAGE,
    entries: rows.rows.map(entry),
    you: own?.rows[0] ? entry(own.rows[0]) : null,
    countries: countries.rows
      .map((row) => ({ ...toCountry(row.name), players: row.players }))
      .filter((item) => item.code)
      .sort((a, b) => a.name.localeCompare(b.name, "en")),
  };
}
