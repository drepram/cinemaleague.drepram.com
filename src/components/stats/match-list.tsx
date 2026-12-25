"use client";

import { useEffect, useRef, useState } from "react";
import { useApi, withQuery } from "@/lib/api";
import { CaretDownIcon } from "@phosphor-icons/react";
import ModeIcon from "@/components/mode-icon";
import { formatDate, formatNumber, formatSigned, modeLabel, plural, RANGE_OPTIONS, RESULT_LABEL, RESULT_LETTER } from "@/lib/stats-format";
import type { CountryRef, MatchDetail, MatchPage, MatchSummary, StatsMode, StatsRange } from "@/lib/stats-types";
import { countryName } from "@/lib/countries";
import Pager from "@/components/pager";
import { modes } from "@/lib/game";
import { Badge, PlayerLink } from "./links";
import { MatchRounds } from "./match-rounds";
import { ApiView, EmptyState, ErrorState, LoadingState } from "./states";

function Detail({ path }: { path: string }) {
  const state = useApi<MatchDetail>(path);
  return <ApiView state={state} loadingLabel="Loading rounds…">{(detail) => <MatchRounds detail={detail} />}</ApiView>;
}

export type MatchListProps = {
  /** "/v1/players/{id}/matches" or "/v1/countries/{code}/matches", without a query. */
  endpoint: string;
  /** The page's category and dates. The list starts with them and can be narrowed or widened on its own. */
  mode?: StatsMode;
  range?: StatsRange;
  /** ISO2 opponent country filter, shared with the head-to-head table. */
  opponent?: string | null;
  onOpponentChange: (code: string | null) => void;
  /** Countries offered in the filter. */
  opponents: CountryRef[];
  pageSize?: number;
  /** Country pages: name the player of this country on each row. Friend matches never count there. */
  showPlayer?: boolean;
  /** Return the MatchDetail route to make a row expandable, or null. */
  detailPath?: (match: MatchSummary) => string | null;
};

const SEARCH_DELAY_MS = 300;
const NO_FILTERS = { mode: null as StatsMode | null, range: null as StatsRange | null, result: "", type: "", forfeit: "", sort: "" };

function Choice({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: React.ReactNode }) {
  return (
    <label>
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>
    </label>
  );
}

function MatchRow({ match, showPlayer, detailPath }: { match: MatchSummary; showPlayer: boolean; detailPath: string | null }) {
  const [open, setOpen] = useState(false);
  const delta = match.ratingDelta;
  return (
    <li className="st-match" tabIndex={-1}>
      <div className="st-match-row">
        <span className={`st-result st-result-${match.result}`} title={RESULT_LABEL[match.result]}>
          <span aria-hidden="true">{RESULT_LETTER[match.result]}</span><span className="st-sr">{RESULT_LABEL[match.result]}</span>
        </span>
        <div className="st-match-who">
          <span className="st-match-names">
            {showPlayer && <><PlayerLink player={match.player} showFlag={false} /><span className="st-muted">vs</span></>}
            <PlayerLink player={match.opponent} />
          </span>
          <span className="st-match-meta">
            <ModeIcon mode={match.mode} /> {modeLabel(match.mode)} · {match.opponent.country.name} · <time dateTime={match.completedAt}>{formatDate(match.completedAt)}</time>
          </span>
          {(match.forfeit || !match.rated) && (
            <span className="st-match-badges">
              {match.forfeit && <Badge>{match.forfeit === "self" ? "Forfeited" : "Opponent forfeited"}</Badge>}
              {!match.rated && <Badge>Unrated</Badge>}
            </span>
          )}
        </div>
        <div className="st-match-score">
          <strong><span className="st-sr">Score </span>{formatNumber(match.score.player)}–{formatNumber(match.score.opponent)}</strong>
          <span>
            {match.correct.player}/5 right
            {delta !== null && <> · <span className={delta > 0 ? "st-up" : delta < 0 ? "st-down" : undefined}><span className="st-sr">Rating </span>{formatSigned(delta)}</span></>}
          </span>
        </div>
        {detailPath && (
          <button type="button" className="st-match-toggle" aria-expanded={open} aria-label={open ? "Hide rounds" : "Show rounds"} onClick={() => setOpen((value) => !value)}>
            <CaretDownIcon className="icon" weight="bold" aria-hidden="true" />
          </button>
        )}
      </div>
      {detailPath && open && <div className="st-match-detail"><Detail path={detailPath} /></div>}
    </li>
  );
}

/** A player's or country's matches, searchable and filterable, with "Load more". */
export function MatchList({ endpoint, mode = "all", range = "all", opponent = null, onOpponentChange, opponents, pageSize = 10, showPlayer = false, detailPath }: MatchListProps) {
  const [filters, setFilters] = useState(NO_FILTERS);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(draft.trim()), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft]);

  const shownMode = filters.mode ?? mode;
  const shownRange = filters.range ?? range;
  const url = withQuery(endpoint, { mode: shownMode, range: shownRange, opponent, q: search, result: filters.result, type: filters.type, forfeit: filters.forfeit, sort: filters.sort, limit: pageSize });
  // A page number belongs to one set of filters; changing them starts again at the first.
  const [turned, setTurned] = useState({ url, page: 1 });
  const page = turned.url === url ? turned.page : 1;
  const { data, status, error, retry } = useApi<MatchPage>(withQuery(url, { page: page > 1 ? page : null }));
  const matches = data?.matches ?? null;
  const total = data?.total ?? null;
  // While the next results load, the ones on screen stay up so the page keeps its height.
  const stale = status === "loading" && data !== null;
  const set = (change: Partial<typeof NO_FILTERS>) => setFilters((current) => ({ ...current, ...change }));
  const changed = Boolean(draft || opponent || filters.result || filters.type || filters.forfeit || filters.sort) || shownMode !== mode || shownRange !== range;
  const searchBox = useRef<HTMLInputElement>(null);
  const clear = () => {
    setFilters(NO_FILTERS);
    setDraft("");
    setSearch("");
    onOpponentChange(null);
    // The button goes away with the filters.
    searchBox.current?.focus();
  };

  const list = useRef<HTMLUListElement>(null);
  const turn = (next: number) => {
    setTurned({ url, page: next });
    searchBox.current?.closest("section")?.scrollIntoView({ block: "start" });
    list.current?.focus({ preventScroll: true });
  };

  return (
    <div className="st-matches">
      <form className="st-match-filters" role="search" aria-label="Search and filter matches" onSubmit={(event) => { event.preventDefault(); setSearch(draft.trim()); }}>
        <input ref={searchBox} type="search" value={draft} maxLength={40} onChange={(event) => setDraft(event.target.value)} placeholder="Search opponent, country or film" aria-label="Search opponent, country or film" autoComplete="off" spellCheck={false} />
        <Choice label="Category" value={shownMode} onChange={(value) => set({ mode: value as StatsMode })}>
          <option value="all">All categories</option>
          {modes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </Choice>
        <Choice label="Dates" value={shownRange} onChange={(value) => set({ range: value as StatsRange })}>
          {RANGE_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
        </Choice>
        <Choice label="Result" value={filters.result} onChange={(result) => set({ result })}>
          <option value="">Any result</option>
          <option value="win">Wins</option>
          <option value="draw">Draws</option>
          <option value="loss">Losses</option>
        </Choice>
        <Choice label="Opponent country" value={opponent ?? ""} onChange={(code) => onOpponentChange(code || null)}>
          <option value="">Any country</option>
          {opponent && !opponents.some((item) => item.code === opponent) && <option value={opponent}>{countryName(opponent) ?? opponent}</option>}
          {[...opponents].sort((a, b) => a.name.localeCompare(b.name)).map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
        </Choice>
        {!showPlayer && (
          <Choice label="Match type" value={filters.type} onChange={(type) => set({ type })}>
            <option value="">Ranked and friend</option>
            <option value="ranked">Ranked only</option>
            <option value="unrated">Friend only</option>
          </Choice>
        )}
        <Choice label="Ending" value={filters.forfeit} onChange={(forfeit) => set({ forfeit })}>
          <option value="">Any ending</option>
          <option value="any">Forfeits only</option>
        </Choice>
        <Choice label="Order" value={filters.sort} onChange={(sort) => set({ sort })}>
          <option value="">Newest first</option>
          <option value="oldest">Oldest first</option>
        </Choice>
      </form>
      <p className="st-filter-note">
        <span role="status">{total === null ? "Searching…" : plural(total, "match", "matches")}</span>
        {changed && <button type="button" className="link-button" onClick={clear}>Clear filters</button>}
      </p>
      {matches && matches.length > 0 && (
        <ul ref={list} tabIndex={-1} className={stale ? "st-stale" : undefined} aria-busy={stale}>{matches.map((match) => <MatchRow key={match.id} match={match} showPlayer={showPlayer} detailPath={detailPath?.(match) ?? null} />)}</ul>
      )}
      {matches && matches.length === 0 && !stale && <EmptyState title="No matches here">Try a different search or fewer filters.</EmptyState>}
      {error && <ErrorState message={error.message} onRetry={retry} />}
      {!data && !error && <LoadingState label="Loading matches…" />}
      {total !== null && <Pager page={page} count={Math.ceil(total / pageSize)} onTurn={turn} label="Match pages" />}
    </div>
  );
}
