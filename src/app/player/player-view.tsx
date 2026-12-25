"use client";

import { ShareNetworkIcon } from "@phosphor-icons/react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  ActivityHeatmap, ApiView, CountryLink, EmptyState, ErrorState, FilterBar, HeadToHeadTable,
  MatchList, ModeCards, RatingChart, RatingLines, RankChart, Section, StatsShell, type NavLink,
} from "@/components/stats";
import { trackAnalytics } from "@/lib/analytics";
import { playerHref, useApi, withQuery } from "@/lib/api";
import { siteLinks } from "@/lib/site-links";
import { formatDate, modeLabel, parseMode, parseRange, RANGE_PHRASE, SAMPLE } from "@/lib/stats-format";
import type { PlayerStats, StatsMode, StatsRange } from "@/lib/stats-types";
import {
  AccuracySection, ComebackSection, ExpectationSection, FilmSection, HighlightsSection, SummarySection,
} from "./player-sections";
import StreaksSection from "./streaks-section";
import { useOwnPlayer } from "./use-own-player";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type FilterChange = (next: { mode?: StatsMode; range?: StatsRange }) => void;

function NotFound() {
  return (
    <>
      <h1 className="st-sr">Player not found</h1>
      <EmptyState title="Player not found">
        <p>There is no player at this address. Check that the link is complete.</p>
        <p className="st-gap"><Link className="button" href="/player">See your own stats</Link></p>
      </EmptyState>
    </>
  );
}

export default function PlayerView() {
  const params = useSearchParams();
  const idParam = usePathname().match(/^\/player\/([^/]+)/)?.[1] ?? null;
  const mode = parseMode(params.get("mode"));
  const range = parseRange(params.get("range"));
  const own = useOwnPlayer(idParam === null);
  const invalid = idParam !== null && !uuidPattern.test(idParam);
  const playerId = idParam === null ? own.id : invalid ? null : idParam.toLowerCase();
  const isOwn = playerId !== null && own.id === playerId;

  const setFilters: FilterChange = (next) => {
    // Not router.replace: that would load the whole page again for an address the router does not know.
    window.history.replaceState(null, "", playerHref(idParam, { mode: next.mode ?? mode, range: next.range ?? range }));
  };

  const navLinks: NavLink[] = [
    { href: "/", label: "Play" },
    ...(idParam !== null && !isOwn ? [{ href: "/player", label: "My stats" }] : []),
    ...siteLinks,
  ];

  return (
    <StatsShell navLinks={navLinks}>
      {invalid ? <NotFound />
        : idParam === null && own.status === "error" ? (
          <>
            <h1 className="st-sr">Player stats</h1>
            <ErrorState message="Your profile could not be loaded. Check your connection and try again." onRetry={own.retry} />
          </>
        ) : (
          <Profile key={playerId ?? "own"} playerId={playerId} isOwn={isOwn} identityKnown={own.status !== "loading"} mode={mode} range={range} onFilters={setFilters} />
        )}
    </StatsShell>
  );
}

function Profile({ playerId, isOwn, identityKnown, mode, range, onFilters }: {
  playerId: string | null;
  isOwn: boolean;
  identityKnown: boolean;
  mode: StatsMode;
  range: StatsRange;
  onFilters: FilterChange;
}) {
  const state = useApi<PlayerStats>(playerId ? withQuery(`/v1/players/${playerId}/stats`, { mode, range }) : null);
  const tracked = useRef(false);
  const loaded = state.data !== null;

  useEffect(() => {
    if (!loaded || !identityKnown || tracked.current) return;
    tracked.current = true;
    // The page address carries a player id, so the automatic URL properties are replaced.
    const url = `${window.location.origin}/player`;
    trackAnalytics("player_stats_viewed", {
      profile: isOwn ? "own" : "other",
      game_mode: mode,
      date_range: range,
      $current_url: url,
      $referrer: "",
      $session_entry_url: url,
    });
  }, [loaded, identityKnown, isOwn, mode, range]);

  if (state.status === "not-found") return <NotFound />;
  return (
    <>
      {!state.data && <h1 className="st-sr">Player stats</h1>}
      <ApiView state={state} loadingLabel="Loading stats…">
        {(data) => <Stats data={data} isOwn={isOwn} mode={mode} range={range} onFilters={onFilters} />}
      </ApiView>
    </>
  );
}

function ProfileHeader({ data, isOwn, mode, range }: { data: PlayerStats; isOwn: boolean; mode: StatsMode; range: StatsRange }) {
  const { player } = data;
  const [status, setStatus] = useState("");
  const share = async () => {
    const url = `${window.location.origin}${playerHref(player.id, { mode, range })}`;
    try {
      if (navigator.share) await navigator.share({ url });
      else {
        await navigator.clipboard.writeText(url);
        setStatus("Link copied");
      }
    } catch (error) {
      // Closing the share sheet is not a failure. Otherwise show the link to copy by hand.
      if (!(error instanceof DOMException && error.name === "AbortError")) setStatus(url);
    }
  };
  return (
    <div className="st-profile">
      <div className="st-profile-title">
        <h1 className="page-title">{player.handle}</h1>
        {isOwn && <span className="st-you">You</span>}
        {isOwn && (
          <button type="button" className="button button-small" onClick={share}>
            <ShareNetworkIcon className="icon" weight="bold" aria-hidden="true" /> Share
          </button>
        )}
        <span className="st-muted" role="status">{status}</span>
      </div>
      <div className="st-profile-meta">
        <CountryLink country={player.country} />
        {isOwn && !player.signedIn && <Link className="link-button" href="/account">Sign in to pick a username and get ranked</Link>}
        <span className="st-muted" aria-hidden="true">·</span>
        <span className="st-muted">Joined <time dateTime={player.joinedAt}>{formatDate(player.joinedAt)}</time></span>
      </div>
    </div>
  );
}

function Stats({ data, isOwn, mode, range, onFilters }: { data: PlayerStats; isOwn: boolean; mode: StatsMode; range: StatsRange; onFilters: FilterChange }) {
  const [opponent, setOpponent] = useState<string | null>(null);
  // Labels follow the data on screen, which lags behind the URL while it reloads.
  const shown = data.filters;
  const everRanked = data.modes.some((item) => item.games > 0);
  const hasRecord = data.record.matches > 0;
  const filtered = mode !== "all" || range !== "all";
  const showHistory = everRanked || filtered || data.record.unratedMatches > 0;
  const who = isOwn ? "you" : "this player";
  const endpoint = `/v1/players/${data.player.id}/matches`;

  const showOpponent = (code: string | null) => {
    setOpponent(code);
    if (!code) return;
    const section = document.getElementById("match-history");
    section?.scrollIntoView({ block: "start" });
    section?.focus({ preventScroll: true });
  };

  const history = showHistory && (
    <Section flat id="match-history" title="Match history" description="Friend matches are unrated.">
      <MatchList
        endpoint={endpoint}
        mode={mode}
        range={range}
        opponent={opponent}
        onOpponentChange={setOpponent}
        opponents={data.headToHead.map((row) => row.opponent)}
        detailPath={(match) => `${endpoint}/${match.id}`}
      />
    </Section>
  );

  const activity = (
    <Section title="Activity" description="Ranked matches per day in UTC, past year.">
      <ActivityHeatmap activity={data.activity} />
    </Section>
  );

  const filters = (
    <FilterBar range={range} onRangeChange={(next) => onFilters({ range: next })} />
  );

  return (
    <div className="st-profile-body">
      <ProfileHeader data={data} isOwn={isOwn} mode={mode} range={range} />

      {(everRanked || isOwn) && <StreaksSection playerId={data.player.id} isOwn={isOwn} />}

      {!everRanked ? (
        <>
          <section className="st-panel" aria-label="No ranked matches yet">
            <EmptyState title={isOwn ? "Your stats start with your first ranked duel" : "No ranked matches yet"}>
              <p>{isOwn ? "Play one and your rating, record and film knowledge will build up here. Friend matches are not ranked." : "Stats appear here once this player finishes a ranked match."}</p>
              <p className="st-gap"><Link className="button button-dark" href="/">{isOwn ? "Play a duel" : "Play Cinema League"}</Link></p>
            </EmptyState>
          </section>
          {/* A link can arrive with a category picked, so there has to be a way back to all of them. */}
          {mode !== "all" && <ModeCards modes={data.modes} selected={mode} onSelect={(next) => onFilters({ mode: next })} />}
          {showHistory && filters}
          {history}
        </>
      ) : (
        <>
          {filters}
          <Section flat title="Ratings by mode" description="Current ratings. Tap a mode to focus on it.">
            <ModeCards modes={data.modes} selected={mode} onSelect={(next) => onFilters({ mode: next })} />
          </Section>
          {hasRecord ? (
            <>
              <SummarySection data={data} />
              <Section
                title="Elo history"
                description={shown.mode === "all" ? "One line per mode." : "Rating after each ranked match."}
              >
                {data.history ? <RatingChart key={data.history.mode} history={data.history} /> : <RatingLines histories={data.histories} />}
              </Section>
              <Section title="Rank history" description="Rank at the end of each day in UTC.">
                <RankChart histories={data.rankHistory} empty={data.player.signedIn ? "Ranks start after 5 games." : "Sign in to get ranked."} />
              </Section>
              <Section flat title="Head-to-head by country" description={`Score rate needs ${SAMPLE.headToHead} matches against a country.`}>
                <HeadToHeadTable rows={data.headToHead} selected={opponent} onSelect={showOpponent} />
              </Section>
              <AccuracySection data={data} />
              <FilmSection data={data} />
              <HighlightsSection data={data} />
              <ExpectationSection data={data} who={who} />
              <ComebackSection data={data} />
              {activity}
              {history}
            </>
          ) : (
            <>
              <section className="st-panel" aria-label="No ranked matches for this filter">
                <EmptyState title={`No ranked matches in ${shown.mode === "all" ? "any mode" : modeLabel(shown.mode)} ${RANGE_PHRASE[shown.range]}`}>
                  <p><button type="button" className="button" onClick={() => onFilters({ mode: "all", range: "all" })}>Show all modes, all time</button></p>
                </EmptyState>
              </section>
              {activity}
              {history}
            </>
          )}
        </>
      )}
    </div>
  );
}
