import { Pool } from "pg";
import { createClient } from "redis";
import { config } from "../src/config.mjs";
import { calculateElo, matchResult } from "../src/elo.mjs";
import { updateLeaderboardIndexes } from "../src/leaderboard.mjs";

const pool = new Pool({ connectionString: config.databaseUrl });
const redis = createClient({ url: config.redisUrl });

try {
  await redis.connect();
  const client = await pool.connect();
  const leaderboardUpdates = [];
  let rebuiltMatches = 0;
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM rating_events WHERE scope = 'country'");
    await client.query("DELETE FROM country_ratings");
    const matches = await client.query(
      `SELECT m.* FROM matches m
       WHERE m.status = 'completed' AND m.rated = true AND m.country_a <> m.country_b
       ORDER BY m.completed_at, m.id`,
    );
    const ratings = new Map();

    for (const match of matches.rows) {
      const countries = [match.country_a, match.country_b];
      const old = countries.map((country) => ratings.get(`${match.mode}:${country}`) ?? { rating: 1500, games: 0 });
      const resultA = match.forfeit_player_id
        ? (match.forfeit_player_id === match.player_a_id ? 0 : 1)
        : matchResult(match.score_a, match.score_b);
      const results = [resultA, 1 - resultA];
      for (let index = 0; index < 2; index += 1) {
        const country = countries[index];
        const before = old[index];
        const next = calculateElo(before.rating, old[1 - index].rating, before.games, results[index]);
        const wins = results[index] === 1 ? 1 : 0;
        const draws = results[index] === 0.5 ? 1 : 0;
        const losses = results[index] === 0 ? 1 : 0;
        await client.query(
          `INSERT INTO country_ratings (country_code, mode, rating, games, wins, draws, losses)
           VALUES ($1, $2, $3, 1, $4, $5, $6)
           ON CONFLICT (country_code, mode) DO UPDATE SET rating = $3, games = country_ratings.games + 1,
             wins = country_ratings.wins + $4, draws = country_ratings.draws + $5,
             losses = country_ratings.losses + $6, updated_at = now()`,
          [country, match.mode, next.rating, wins, draws, losses],
        );
        await client.query(
          `INSERT INTO rating_events (match_id, scope, subject_id, mode, before_rating, after_rating, delta)
           VALUES ($1, 'country', $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
          [match.id, country, match.mode, before.rating, next.rating, next.delta],
        );
        ratings.set(`${match.mode}:${country}`, { rating: next.rating, games: before.games + 1 });
        leaderboardUpdates.push({ scope: "countries", mode: match.mode, subjectId: country, rating: next.rating });
      }
      rebuiltMatches += 1;
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  if (leaderboardUpdates.length) await updateLeaderboardIndexes(redis, leaderboardUpdates);
  console.log(`Rebuilt country Elo for ${rebuiltMatches} completed ranked cross-country matches, starting from 1500.`);
} finally {
  if (redis.isOpen) await redis.quit();
  await pool.end();
}
