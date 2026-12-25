# Cinema League

A responsive cinema-recognition game. The client can use the VPS API for device guest sessions, matchmaking, ratings and leaderboards. The API uses PostgreSQL for durable match/rating data and Redis for the TMDB cache, rate limiting, matchmaking queue, and leaderboard indexes.

## Run locally

```sh
pnpm install
cp .env.example .env
# Set READ_ACCESS_TOKEN or KEY in .env. READ_ACCESS_TOKEN is preferred.
pnpm dev
```

Open `http://localhost:3000`. The page uses `http://localhost:4100` when the API is running locally. If it cannot reach the API, it shows a connection error and live matches are unavailable.

## TMDB

The API reads `READ_ACCESS_TOKEN` first and `KEY` as a fallback. Redis cache-aside keeps the private server catalogue for six hours, a stale copy for seven days, and a distributed lock prevents cache stampedes. The pool combines the balanced 300-film popularity mix with all 500 films from Letterboxd’s official top-500 list, matched to TMDB and deduplicated by TMDB ID. A Redis token bucket limits outbound TMDB requests. Backdrop selection prefers landscape images whose `iso_639_1` is `null`. Answers and the complete catalogue are never exposed through a public catalogue route.

The app displays the TMDB attribution below the game. TMDB data and images remain subject to TMDB's terms and attribution requirements. The supplied image paths are preview material, not a license grant for commercial use.

## Public statistics pages

Player pages (`/player/<id>`, or `/player` for your own profile), country pages (`/country/<code>`) and the player leaderboard (`/leaderboard`) are public. Players appear under a generated handle, or a username if they signed in and chose one at `/account`. Only signed-in players with 5 or more games in a category are ranked. The home screen links to the stats pages from the "Your live stats" card and from each row of the country table. Player ids, countries and search text are removed from page addresses before events go to PostHog; tags in the Google Tag Manager container still see the full address.

## Google-linked profiles

Players can continue as guests or sign in with Google to use the same player ratings and match history across devices. The API verifies Google OpenID Connect tokens and stores Google subject/email/profile metadata plus hashed, expiring session tokens. Configure `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` only in the API server's `.env` (mode `0600`), and set `GOOGLE_REDIRECT_URI=https://cinemaleague.drepram.com/v1/auth/google/callback`. In Google Cloud Console, add `https://cinemaleague.drepram.com` as an authorized origin and that callback URL as an authorized redirect URI. Restart the API with `pm2 restart cinenations-api --update-env` after configuring credentials. Without those values, the app keeps guest play available and displays Google sign-in as not configured.

Country and territory names and flags use the `world-countries` dataset (250 entries).

## Checks

```sh
pnpm test
pnpm exec tsc --noEmit
pnpm build
```

## Read-only production load test

```sh
pnpm load-test
```

The ramp tests the homepage, `/health`, and public leaderboards with up to 10,000 parallel workers. It uses synthetic device IDs and does not create players, matches, answers, or rating changes. The test stops early if network, 5xx, or rate-limit failures exceed 5%. Example larger run: `pnpm load-test --levels=1000,2500,5000,10000 --stage-seconds=8 --interval-ms=1000`. Add `--stats` to include the public statistics routes.

## CI/CD

`.github/workflows/deploy.yml` runs on pushes to `main` and supports manual dispatch. It runs lint, frontend/API tests, type checks, and a production build before deploying the API to the VPS and the static frontend to Cloudflare Pages. Configure these GitHub Actions secrets before the first workflow run: `CLOUDFLARE_API_TOKEN` (Pages write), `CLOUDFLARE_ACCOUNT_ID` (the workflow also accepts `CLOUDFLARE_API_ID`), `DEPLOY_HOST`, `DEPLOY_PORT`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, and `DEPLOY_KNOWN_HOSTS`. `NEXT_PUBLIC_POSTHOG_KEY` is optional; without it, analytics remains disabled in the build.

## Google sign-in setup

Google sign-in is optional and stays disabled until the API has credentials. In Google Cloud Console, create an OAuth client of type **Web application** and authorize this origin and callback:

- Authorized origin: `https://cinemaleague.drepram.com`
- Authorized redirect URI: `https://cinemaleague.drepram.com/v1/auth/google/callback`

Add `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` to `/home/andre/cinenations/.env` on the VPS (mode `0600`), then run `pm2 restart cinenations-api --update-env`. Keep the client secret on the API server; it is not needed in GitHub Actions or the Pages build.

## API, Redis, and PostgreSQL

```sh
docker compose up -d --build
curl http://127.0.0.1:4100/health
pnpm --dir api test
pnpm --dir api smoke
```

The API source, data model, Redis keys, endpoint contracts, and VPS deployment steps are in `VPS_API.md`. The local compose setup stores data in named Docker volumes.

## Cloudflare Pages and same-host routing

The Next.js app exports to `out/`. The build reads `READ_ACCESS_TOKEN` or `KEY` from `.env` for catalogue validation, but does not export the answer catalogue into public static assets. Set `NEXT_PUBLIC_API_BASE_URL` to the app's HTTPS origin before rebuilding Pages to enable ranked matches and live leaderboard reads.

```sh
fnm exec --using=22 pnpm install
fnm exec --using=22 pnpm build
fnm exec --using=22 pnpm pages:dev
fnm exec --using=22 pnpm deploy:pages
```

Rebuild and redeploy after changing the catalogue or TMDB credentials. Never include `.env` in the uploaded `out/` directory.

The canonical site is `https://cinemaleague.drepram.com`, attached to the `cinema-nations` Pages project. Pages Functions proxy `/v1/*` and `/health` to the VPS API at `cinenations.drepram.com`. The old site hostname redirects to the canonical domain, and `cl.drepram.com` redirects in Pages middleware.
