# Cinema League VPS API

## Service layout

The first backend is one Fastify service behind Nginx. PostgreSQL stores player identities, matches, answers, rating rows, and the immutable rating ledger. Redis holds the TMDB catalogue cache, matchmaking queue, rate-limit buckets, and rebuildable leaderboard sorted sets.

```mermaid
flowchart LR
  Web[Cloudflare Pages client] -->|HTTPS REST + device UUID| Nginx[Nginx on VPS]
  Nginx --> API[Fastify API]
  API --> PG[(PostgreSQL: durable truth)]
  API --> Redis[(Redis: cache, queue, rate limits, rankings)]
  API --> TMDB[TMDB API]
  API --> Board[Redis sorted-set leaderboard]
  PG -->|rebuild after Redis loss| Board
```

This stays a modular monolith. A queue broker or multiple API services is not needed for the current traffic scale.

## Redis design

| Key family | Value | Lifetime / recovery |
|---|---|---|
| `tmdb:catalog:v4` | Combined popularity pool and 500 Letterboxd films, matched to TMDB | 6 hours; cached from TMDB on miss |
| `tmdb:catalog:stale:v4` | Last successful catalogue | 7 days; served if TMDB fails |
| `tmdb:catalog:lock:v4` | Random refresh owner token | 120 seconds; Lua compare-delete releases it |
| `ratelimit:tmdb:global` | Shared token-bucket state | Refilled at configured rate, default 4 requests/second and burst of 10 |
| `rate:api:<device-hash-or-ip>` | API request token bucket | Default burst 90, refill 3 requests/second |
| `rate:stats:<ip>` | Token bucket for the public statistics routes | Burst 60, refill 2 requests/second |
| `stats:v1:player:<id>:<mode>:<range>` | Cached `PlayerStats` response | 20 seconds |
| `stats:v1:streaks:<id>` | Cached match history behind `/streaks`; date-dependent fields are computed on every request | 20 seconds |
| `stats:v1:country:<code>:<mode>:<range>` | Cached `CountryStats` response | 20 seconds |
| `stats:v1:global-question-types:<mode>:<range>` | All-player accuracy baseline for country pages | 20 seconds |
| `matchmaking:queue:<mode>` | Waiting player IDs, ordered by enqueue time | Ephemeral; old entries are removed after 2 minutes |
| `matchmaking:lock:<mode>` | Queue-pairing lock token | 120 seconds, atomic Redis `SET NX PX`; covers a cold combined catalogue refresh |
| `matchmaking:player-lock:<player-id>` | Prevents one device entering parallel mode queues | 120 seconds, compare-delete Lua release |
| `matchmaking:result:<mode>:<player-id>` | Newly created match ID | 2 minutes; the durable match is in PostgreSQL |
| `cinenations:bot:busy:<player-id>` | Prevents the bot runner from assigning one bot twice | 10-minute lease, released after the match |
| `leaderboard:v3:<scope>:<mode>` | Sorted set of player or country IDs scored by Elo | 60-second index lease; dropped when a rating changes; read with Redis 6.0-compatible `ZREVRANGE WITHSCORES`; rebuilt from PostgreSQL on the next read |
| `leaderboard:v3:generation:<scope>:<mode>` | Update counter that stops a rebuild publishing stale ratings | 1 hour |

TMDB refresh uses cache-aside and a Redis lock so concurrent catalogue misses cause one refresh. TMDB calls pass through a shared Redis token bucket. If TMDB is unavailable, the service serves the last successful combined catalogue. Redis is not the source of truth for player ratings or completed matches.

## Player identity and Google sign-in

Guests keep a random UUID in browser local storage; the API hashes it and uses it to resolve the guest player. Optional Google OAuth links that player to Google's stable subject identifier. The API stores a verified email and optional display name/avatar, plus a hashed 30-day session token in `auth_sessions`. The raw OAuth session token is sent only as a secure, HttpOnly, SameSite=Lax cookie. On another device, signing in with the same Google identity resolves the same `players` row and ratings. The API never receives or stores a Google password and never links identities by email alone. A device ID by itself is not an authorization credential; the server still validates match membership, answers, and scores.

Google sign-in is enabled only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are configured in the private VPS `.env`. Register `https://cinemaleague.drepram.com/v1/auth/google/callback` as an authorized redirect URI and `https://cinemaleague.drepram.com` as an authorized origin. Clearing local storage does not delete the Google-linked profile or server records.

The API returns a player Elo row for each mode. Each row includes `recent`, the latest 12 rated games in that mode, oldest first, with `matchId`, `before`, `after`, and `outcome` (`win`, `draw`, or `loss`). These come from `rating_events`, so matches played before this field existed are included. Player Elo and country Elo are separate. Country membership is snapshotted on each match.

## Match rules

- Public mode labels are A Bit of Everything (`mixed`), Hidden Gems (`deep-cuts`), Name That Film (`mainstream`), Who Directed It? (`arthouse`), Where's It From? (`world`), and When Was It Made? (`cinephile`). Internal API and database slugs stay stable. A Bit of Everything randomly chooses one of the original four question types for each round. Hidden Gems does the same using the low-audience tail of the catalogue's log-scaled popularity distribution.
- Redis pairs two waiting devices for the same mode. Match details and questions are inserted into PostgreSQL.
- Friend matches use an expiring eight-character invite code and create the same authoritative server match once a second device joins.
- The server chooses five distinct films, the four options, the correct answer, and each 15-second deadline.
- A correct answer earns 100 base points plus up to 100 speed points for the time remaining; a wrong answer or timeout earns zero. The faster correct answer scores more.
- Clients poll match state. Both answer outcomes and score changes are revealed together after both players answer or time out, with a short reveal period before the next round. Clients submit an option index and an idempotency key. A unique database constraint prevents duplicate scoring.
- The server resolves unanswered rounds as incorrect and finishes after round five. It never trusts a client score.
- On completion, one PostgreSQL transaction settles each ranked device's Elo, each involved country's Elo, and rating-ledger rows. Friend matches are unranked. `rating_settled` prevents double settlement.
- Bots select from the same server-issued questions after randomized, human-like thinking delays. Bots matched with people play rated matches; occasional bot-vs-bot scrimmages are unranked. A bot rival accepts rematch requests automatically, and the bot manager discovers active matches after restart.
- Human rematch votes include a mode. A rematch starts only when both players agree on the same mode; changing category proposes a new mode and the other player must accept it.
- Leaving a ranked match forfeits it; the quitter loses with a double Elo penalty. Friendly matches remain unranked.
- Player Elo starts at 1200; country Elo starts at 1500. K is 40 for the first 20 games and 16 after that. Wins, draws, and losses use the standard expected-score formula, with every win/loss moving at least one point.
- Player leaderboards show a human identity only after five rated games in that mode. Country ratings appear after the first ranked match between different countries. Every ranked public match counts toward both participants' Elo, including human-vs-bot matches. Bot ratings are maintained for Elo calculations and matchmaking, but bots do not appear on the public player leaderboard. There is no repeat-opponent rating cap.
- Public matchmaking prefers a waiting opponent within 200 Elo points, then falls back to the oldest waiting player.
- Deep-cuts difficulty uses Letterboxd viewer counts when present and falls back to TMDB vote counts, the audience-size metadata currently available in the checked-in catalogue source.
- The server updates Redis sorted sets after the database commit. If that update fails, the next leaderboard request rebuilds its index from PostgreSQL.

Twenty-two background opponents are seeded across major ranking countries and regions. The bot manager selects them in randomized order, pairs waiting people with bots, and can keep up to 10 bot matches running in parallel. Bot country assignments are preserved from their seed records instead of being replaced by the VPS IP fallback. When the human queues are idle, the manager occasionally starts an unrated bot-vs-bot scrimmage. Bots answer from the same server-issued question state. Bot devices keep Elo for rated match calculations but are excluded from the public player table.

## API surface

| Method and route | Purpose |
|---|---|
| `GET /health` | PostgreSQL and Redis readiness |
| `POST /v1/guest/session` | Create or return the device guest and its per-mode ratings |
| `POST /v1/auth/google/start` | Begin Google OAuth and bind OAuth state to the current guest profile |
| `GET /v1/auth/google/callback` | Verify Google identity, link/resolve the player, and set a session cookie |
| `POST /v1/auth/logout` | Revoke the current Google session |
| `PATCH /v1/me/country` | Deprecated; returns `410 country_auto_detected` because country is IP-derived |
| `GET /v1/me` | Guest/Google-linked profile identity and per-mode ratings |
| `POST /v1/matches/queue` | Join the stranger queue or return the paired match ID |
| `DELETE /v1/matches/queue?mode=...` | Leave the queue |
| `POST /v1/friends` | Create a 30-minute friend invite for a mode and country |
| `GET /v1/friends/:code` | Read an invite creator's waiting/matched state |
| `POST /v1/friends/:code/join` | Join a live friend match |
| `DELETE /v1/friends/:code` | Cancel an unmatched invite |
| `GET /v1/matches/:id` | Authoritative question, deadline, scores, and opponent answer state. Active matches include `finishedRounds`, whether each player was right in every finished round. Completed matches include `is_best` on each rating change, true when it is a new highest rating |
| `POST /v1/matches/:id/answers` | Submit `{roundIndex, optionIndex}` with `Idempotency-Key` |
| `POST /v1/matches/:id/forfeit` | End the match as a forfeit by the calling player |
| `GET /v1/matches/:id/rematch` | Read opponent rematch request state |
| `POST /v1/matches/:id/rematch` | Request or accept a same-opponent rematch |
| `GET /v1/leaderboard?scope=players&mode=...` | Device leaderboard for one mode |
| `GET /v1/leaderboard?scope=countries&mode=...` | Country leaderboard for one mode |
| `PATCH /v1/me/username` | Signed-in players set `{ username }`: 3-20 letters, numbers or underscores, unique ignoring capitals, changeable once every 30 days |
| `GET /v1/leaderboard/players?mode&country&q&page&player` | Public board of signed-in humans with 5 or more games, 25 per page. `country` (ISO code) ranks within that country, `q` finds names without changing ranks, `player` adds that player's rank |
| `GET /v1/players/:playerId/stats?mode&range` | Public player statistics |
| `GET /v1/players/:playerId/streaks` | Public day, win and correct-answer streaks |
| `GET /v1/players/:playerId/matches?mode&range&opponent&q&result&type&forfeit&sort&limit&page` | Public match history. `q` (40 characters) finds an opponent, opponent country or film; `result` is win, draw or loss; `type` is ranked or unrated; `forfeit=any`; `sort` is newest (default) or oldest. Numbered pages; `total` counts every match the filters allow |
| `GET /v1/players/:playerId/matches/:matchId` | Round-by-round review of a completed match |
| `GET /v1/countries/:code/stats?mode&range` | Public country statistics |
| `GET /v1/countries/:code/matches?mode&range&opponent&q&result&forfeit&sort&limit&page` | Country match history, with the same search and filters |

## Public statistics

Response shapes are defined in `src/lib/stats-types.ts` and built by `api/src/stats.mjs`. The six statistics routes are public, read-only and need no `X-Device-ID`; they never create or modify a player. Every profile is public under a generated handle or chosen username. Email, Google profile, device hashes and last-seen times are never returned.

- With `mode=all`, country and player stats pick no category: `history` is null, `histories` has one line per category played, and `topPlayers.leaders` holds the first-ranked player of each. Country `contributors` and a category's `topPlayers.players` run to 100 entries.
- Page figures add up at most the newest 50,000 matches of a player or country. Match lists and their totals cover every match.
- `rankHistory` lists, per category, the rank at the end of each UTC day since first ranked. `history.points[].opponent` and `highlights[].opponent` are players with a `guest` flag.
- `mode` is `all` (default) or a game mode; `range` is `7d`, `30d`, `90d` or `all` (default). `opponent` is an ISO alpha-2 country code. `limit` defaults to 20 and is capped at 100. `page` starts at 1 and goes up to 2000; every response carries `total`, `page` and `pageSize`.
- Invalid values return 400. An unknown player, country or match returns 404. A match that is active, or that the player was not in, also returns 404.
- Only completed matches count, and a forfeit is a loss for the forfeiter. Records, charts and breakdowns use rated matches; unrated friend matches appear only in the player's match list and review. Country figures also require two different countries.
- Only revealed rounds count. A revealed round with no stored answer is a timeout.
- `highlights[].value`: `best-win` is the beaten opponent's pre-match rating, `biggest-margin` points, `fastest-answer` milliseconds, `perfect-matches` the number of matches with 5 correct answers (linked to the latest), `biggest-gain` rating points. A highlight with no data is omitted.
- `comebacks` covers matches that reached round 3 with the player behind after two rounds. `topPlayers[].rank` is the position within that country. `byQuestionType.global*` covers both sides of all ranked cross-country matches under the same filters.

### Streaks

`GET /v1/players/:playerId/streaks` takes no filters. It covers all time and every category, and counts completed rated matches only.

```json
{
  "day": { "current": 3, "best": 9, "playedToday": false, "days": [{ "day": "2026-01-01", "matches": 2 }], "resetsAt": "2026-01-15T00:00:00.000Z" },
  "wins": { "current": 1, "best": 6 },
  "answers": { "current": 4, "best": 17 }
}
```

- Days are UTC. A day counts when the player completed at least one rated match that they did not forfeit. `day.current` is the run ending today, or ending yesterday (still alive until `resetsAt`); otherwise 0.
- `day.days` always has the last 14 UTC days, oldest first, zeros included. `matches` counts the matches that qualify, so a forfeited match is not in it.
- `wins` follows completion order. A draw or loss ends the run; forfeiting is a loss and an opponent's forfeit is a win.
- `answers` follows match completion, then round. A wrong or timed-out revealed round ends the run. Rounds left unrevealed by a forfeit are ignored.
- The match history is cached for 20 seconds; `playedToday`, `current`, `days` and `resetsAt` are computed from the server clock on every request.

At most 3 statistics reads, the player board included, run at once, so live matches keep the rest of the PostgreSQL pool. Up to 50 more wait; beyond that, or when one statement takes over 8 seconds, the route returns 503 `stats_busy`.

Per-address limits (IPv6 grouped by /64) use `CF-Connecting-IP`, or else the address Nginx appends to `X-Forwarded-For`. The Pages Function sets `X-Real-IP` to the visitor, which is what Cloudflare forwards as `CF-Connecting-IP` while both hostnames stay in one zone. If the API ever moves to another zone, every visitor arrives as `2a06:98c0:3600::103` and shares one bucket. A client that reaches the VPS origin directly can forge `CF-Connecting-IP`; restrict the origin to Cloudflare if that matters.

Usernames replace the generated handle everywhere. Profile ranks and a country's `topPlayers` and `contributors` count signed-in humans only, matching `/v1/leaderboard/players`. `topPlayers` and `contributors` need 5 or more rated games in a category, and `contributors` adds up only the categories where the player has them. Pages: `/leaderboard` and `/account`.

## Bot countries

Bots call the API from the server, so their country comes from `bot_devices` and never from the request address. The schema script repairs bot player rows on every boot. It does not rewrite the country snapshots of matches already played, or the country ratings derived from them.

## Local run

The repository `.env` supplies `READ_ACCESS_TOKEN` and `KEY` to the API container. Do not commit it. Docker Compose creates PostgreSQL and Redis with persistent volumes and binds the API only to `127.0.0.1:4100`.

```sh
docker compose up -d --build
curl http://127.0.0.1:4100/health
pnpm --dir api test
pnpm --dir api smoke
```

The statistics integration test is skipped unless `STATS_TEST_DATABASE_URL` is set. It **wipes** that database (its name must end in `_it`) and flushes `STATS_TEST_REDIS_URL` (default `redis://127.0.0.1:6379/3`):

```sh
STATS_TEST_DATABASE_URL=postgres://user:password@127.0.0.1:5432/cinenations_stats_it pnpm --dir api test
```

To test one device registration, send a UUID in `X-Device-ID`:

```sh
curl -X POST http://127.0.0.1:4100/v1/guest/session \
  -H 'Content-Type: application/json' \
  -H 'X-Device-ID: 00000000-0000-4000-8000-000000000001' \
  -d '{"countryCode":"Indonesia"}'
```

The example ID is for local testing only. Redis and PostgreSQL are not exposed on host ports.

## VPS deployment

The local Compose stack includes its own PostgreSQL and an AOF-enabled Redis. The VPS already runs PostgreSQL and PM2, so it uses a dedicated `cinenations` database there and the system Redis service bound to loopback. PostgreSQL is durable truth. Redis holds disposable caches, queue entries, and rebuildable leaderboard indexes. Set `DATABASE_URL`, `REDIS_URL=redis://127.0.0.1:6379`, TMDB credentials, and `APP_ORIGINS` in the project `.env`, with mode `0600`.

The API remains on the VPS at `https://cinenations.drepram.com`; Fastify permanently redirects non-API requests to the canonical site and keeps `/v1/*` available for existing clients. The `cinema-nations` Pages project serves `https://cinemaleague.drepram.com` and uses Pages Functions to proxy API routes to the VPS. `cl.drepram.com` is attached to Pages and redirected by middleware. PM2 runs one API process on loopback port 4100. Redis and PostgreSQL remain private on the VPS.

The VPS API is currently running under PM2 as `cinenations-api`. The project files and `.env` are staged under `/home/andre/cinenations`; the process binds to `127.0.0.1:4100`.

```sh
cd /path/to/cinemaleague/api
pnpm install --prod
pm2 start ecosystem.config.cjs --only cinenations-api --update-env
pnpm bots:seed
pm2 start ecosystem.config.cjs --only cinenations-bots --update-env
pm2 save
```

The frontend uses `https://cinemaleague.drepram.com` as its API base. Cloudflare Pages Functions proxy API calls to the VPS origin at `https://cinenations.drepram.com`. Monitor Redis memory, catalogue refresh age, API 429s, queue wait time, match completion, rating settlement failures, and Redis leaderboard rebuilds. The Cloudflare TMDB secret is unused; the VPS service reads TMDB variables from its process environment.

## Design references applied

The design applies the patterns covered by [Grokking System Design](https://github.com/design-gurus/grokking-system-design): cache-aside and stampede locks for TMDB, a shared atomic token bucket for rate limiting, idempotent answer writes, and Redis sorted sets for leaderboards. PostgreSQL remains durable truth; Redis indexes can be rebuilt. Polling is the first live-match transport because it fits a five-question game and keeps the VPS deployment small. WebSockets can replace polling if measured update latency or request volume requires it.
