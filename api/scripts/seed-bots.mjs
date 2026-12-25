import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { config } from "../src/config.mjs";

const apiBase = process.env.BOT_API_BASE_URL ?? "http://127.0.0.1:4100";
const countries = [
  "Australia", "Canada", "China", "Egypt", "France", "Germany", "India", "Indonesia", "Italy", "Japan",
  "Netherlands", "New Zealand", "Norway", "Philippines", "Poland", "Serbia", "Singapore", "South Korea", "Spain",
  "Switzerland", "United Kingdom", "United States",
];
const pool = new Pool({ connectionString: config.databaseUrl });

try {
  for (const countryCode of countries) {
    const existing = await pool.query("SELECT device_id, player_id FROM bot_devices WHERE country_code = $1", [countryCode]);
    const deviceId = existing.rows[0]?.device_id ?? randomUUID();
    const response = await fetch(`${apiBase}/v1/guest/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
      body: JSON.stringify({ countryCode }),
    });
    if (!response.ok) throw new Error(`Could not prepare bot for ${countryCode}: API returned ${response.status}`);
    const session = await response.json();
    // The API derives a new guest's country from the request address, which is local here.
    await pool.query("UPDATE players SET is_bot = true, country_code = $2 WHERE id = $1", [session.playerId, countryCode]);
    await pool.query(
      `INSERT INTO bot_devices (country_code, player_id, device_id) VALUES ($1, $2, $3)
       ON CONFLICT (country_code) DO UPDATE SET player_id = EXCLUDED.player_id, device_id = EXCLUDED.device_id`,
      [countryCode, session.playerId, deviceId],
    );
  }
  console.log(`Prepared ${countries.length} bot identities: ${countries.join(", ")}.`);
} finally {
  await pool.end();
}
