# Cinema League PostHog setup and dashboard

## Project configuration

1. Create or select a PostHog project and copy its **Project API key** (the public ingestion key, not a personal API key).
2. Set `NEXT_PUBLIC_POSTHOG_KEY` and `NEXT_PUBLIC_POSTHOG_HOST` in the build environment. Use `https://us.i.posthog.com` for US projects or `https://eu.i.posthog.com` for EU projects.
3. Rebuild and deploy the static site after changing either value. The SDK is intentionally inert when no project key is configured.
4. Analytics respects Do Not Track, disables autocapture, and disables session recordings. It sends only explicit product events and does not send device IDs, match IDs, invite codes, country, or answer text. Player ids, countries and search text are removed from page addresses before an event is sent.

## Event catalog

| Event | Properties |
| --- | --- |
| `app_opened` | `path` |
| `mode_selected` | `game_mode`, `selection_context` |
| `match_start_clicked` | `game_mode` |
| `matchmaking_queued` | `game_mode` |
| `matchmaking_failed` | `game_mode` |
| `match_started` | `game_mode`, `is_rated` |
| `answer_submitted` | `game_mode`, `round_number` |
| `answer_submit_failed` | `game_mode`, `round_number` |
| `match_completed` | `game_mode`, `is_rated`, `outcome`, `right_answers`, `was_forfeited` |
| `friend_invite_created` | `game_mode` |
| `friend_invite_joined` | `game_mode` |
| `friend_invite_shared` | `destination` |
| `friend_invite_failed` | `game_mode` |
| `rematch_requested` | `game_mode` |
| `rematch_started` | `game_mode`, `is_rated` |
| `result_shared` | `destination` |
| `player_stats_viewed` | `profile` (`own` or `other`), `game_mode`, `date_range` |
| `country_stats_viewed` | none |

## Dashboard: Cinema League product health

Created in the US PostHog project: <https://us.posthog.com/project/836615/dashboard/2542937>.

Current insights (all set to the last 30 days):

- **Total product events** — total count across all events.
- **Event volume by type** — daily counts for app opens, mode selections, start clicks, queued matches, matches started, answers submitted, matches completed, and rematch requests.
- **Play funnel: open to finish** — `app_opened` → `match_start_clicked` → `match_started` → `answer_submitted` → `match_completed`.
- **Match starts by mode** — `match_started` broken down by `game_mode`.
- **Mode selections by mode** — `mode_selected` totals broken down by `game_mode`.
- **Mode selections by context** — `mode_selected` split between home-screen and rematch category choices.
- **Rematch requests by mode** — `rematch_requested` broken down by `game_mode`.
- **Match outcomes** — `match_completed` broken down by `outcome`.
- **Answers by round** — `answer_submitted` broken down by `round_number`.
- **App opens** — total `app_opened` events.
- **Unique visitors** — unique users for `app_opened`.

The event-volume chart currently covers the eight event types seen in PostHog. The other instrumented events in the catalog above will need to be emitted at least once before PostHog can offer event-specific insights for them. `rematch_started` is now instrumented separately, but its chart can be added after a successful post-deploy rematch is recorded; existing `match_started` already counts rematch starts alongside regular matches.

The PostHog MCP remote server is configured in the global OpenCode config at `~/.config/opencode/opencode.json`. Restart OpenCode and complete PostHog OAuth on first use to enable MCP queries and future dashboard updates.
