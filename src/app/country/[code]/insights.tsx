import { useState } from "react";
import { Badge, CountryLink, EmptyState } from "@/components/stats";
import CountryFlag from "@/components/country-flag";
import Pager from "@/components/pager";
import PlayerRankings from "@/components/player-rankings";
import ModeIcon from "@/components/mode-icon";
import { modes } from "@/lib/game";
import { playerHref } from "@/lib/api";
import { formatNumber, formatPercent, formatSigned, isProvisional, modeLabel, plural, SAMPLE, scoreRate } from "@/lib/stats-format";
import type { Contributor, CountryStats, HeadToHead, ModeSummary } from "@/lib/stats-types";

const record = (row: { wins: number; draws: number; losses: number }) => `${formatNumber(row.wins)}W ${formatNumber(row.draws)}D ${formatNumber(row.losses)}L`;

/** How far from an even score rate a rivalry can be and still be called close. */
const CLOSE_MARGIN = 0.25;

/**
 * Cards picked from opponents met often enough to compare, one per country: a country that earns
 * several titles gets them all on one card. Empty when there are none.
 */
export function rivalries(rows: HeadToHead[]) {
  const eligible = rows.filter((row) => row.matches >= SAMPLE.headToHead);
  if (!eligible.length) return [];
  const rate = (row: HeadToHead) => scoreRate(row) ?? 0;
  const pick = (compare: (a: HeadToHead, b: HeadToHead) => number) => [...eligible].sort((a, b) => compare(a, b) || b.matches - a.matches || a.opponent.name.localeCompare(b.opponent.name))[0];
  const picks = [{ title: "Most played rival", row: pick((a, b) => b.matches - a.matches) }];
  if (eligible.length > 1) {
    const even = (row: HeadToHead) => Math.abs(rate(row) - 0.5);
    const closest = pick((a, b) => even(a) - even(b));
    const best = pick((a, b) => rate(b) - rate(a));
    const worst = pick((a, b) => rate(a) - rate(b));
    if (even(closest) <= CLOSE_MARGIN) picks.push({ title: "Closest rivalry", row: closest });
    if (rate(best) > 0.5) picks.push({ title: "Best record against", row: best });
    if (rate(worst) < 0.5) picks.push({ title: "Toughest opponent", row: worst });
  }
  const cards: { titles: string[]; row: HeadToHead }[] = [];
  for (const { title, row } of picks) {
    const card = cards.find((item) => item.row === row);
    if (card) card.titles.push(title);
    else cards.push({ titles: [title], row });
  }
  return cards;
}

export function RivalryCards({ cards, selected, onSelect }: { cards: ReturnType<typeof rivalries>; selected: string | null; onSelect: (code: string | null) => void }) {
  return (
    <ul className="st-rivals">
      {cards.map(({ titles, row }) => (
        <li key={row.opponent.code}>
          <h3>{titles.join(" · ")}</h3>
          <CountryLink country={row.opponent} />
          <p><strong>{formatPercent(scoreRate(row))}</strong> score rate</p>
          <p className="st-muted">{record(row)} in {plural(row.matches, "match", "matches")}</p>
          <p className="st-muted st-rival-net">{formatSigned(row.netRating)} rating</p>
          <button type="button" className="button button-small" aria-pressed={selected === row.opponent.code} aria-label={`${selected === row.opponent.code ? "Showing" : "Show"} matches against ${row.opponent.name}`} onClick={() => onSelect(selected === row.opponent.code ? null : row.opponent.code)}>
            {selected === row.opponent.code ? "Showing" : "Show matches"}
          </button>
        </li>
      ))}
    </ul>
  );
}

const PER_PAGE = 10;

/** One page of a list, and the pager's state. */
function usePage<T>(rows: T[]) {
  const [turned, setTurned] = useState(1);
  const count = Math.ceil(rows.length / PER_PAGE);
  const page = Math.max(1, Math.min(turned, count));
  return { page, count, turn: setTurned, shown: rows.slice((page - 1) * PER_PAGE, page * PER_PAGE) };
}

export function TopPlayers({ board }: { board: CountryStats["topPlayers"] }) {
  const { page, count, turn, shown } = usePage(board.players);
  const empty = <EmptyState title="No ranked players yet">Sign in and play 5 games in a category to claim the top spot.</EmptyState>;
  if (board.mode === "all") {
    if (!board.leaders.length) return empty;
    return (
      <ul className="st-leaders">
        {modes.flatMap(({ id }) => board.leaders.filter((leader) => leader.mode === id)).map((leader) => (
          <li key={leader.mode}>
            <span className="st-leader-mode"><ModeIcon mode={leader.mode} /> {modeLabel(leader.mode)}</span>
            <a className="row-link" href={playerHref(leader.player.id, { mode: leader.mode })} aria-label={`${leader.player.handle}, first in ${modeLabel(leader.mode)}`} />
            <strong>{leader.player.handle}</strong>
            <span className="st-leader-rating">{formatNumber(leader.rating)}</span>
          </li>
        ))}
      </ul>
    );
  }
  if (!board.players.length) return empty;
  return (
    <>
      <PlayerRankings entries={shown} mode={board.mode} />
      <Pager page={page} count={count} onTurn={turn} label="Top player pages" />
    </>
  );
}

/** Who moved the country's rating most: a podium for the first three, then everyone else. */
export function Contributors({ rows }: { rows: Contributor[] }) {
  const { page, count, turn, shown } = usePage(rows.map((row, index) => ({ ...row, place: index + 1 })));
  if (!rows.length) return <EmptyState title="No contributors yet" />;
  const raised = (row: { place: number }) => row.place <= 3;
  const podium = shown.some(raised);
  return (
    <>
      <ol className={`rankings player-rankings ${podium ? "" : "rankings-flat"}`}>
        {shown.map((row) => (
          <li className={`ranking ${raised(row) ? `podium podium-${row.place}` : ""}`} key={row.player.id} data-tip={`${row.player.handle}\n${plural(row.matches, "match", "matches")}, ${plural(row.wins, "win")}\n${formatSigned(row.netRating)} country rating`}>
            <b>{row.place}</b>
            <CountryFlag country={row.player.country.name} className="leaderboard-country-flag" />
            <strong>{row.player.handle}</strong>
            <span className={`ranking-rating ${raised(row) ? "" : row.netRating > 0 ? "st-up" : row.netRating < 0 ? "st-down" : ""}`}>{formatSigned(row.netRating)}</span>
            {!raised(row) && <span className="ranking-games">{formatNumber(row.matches)}</span>}
            <a className="row-link" href={playerHref(row.player.id)} aria-label={`${row.player.handle} stats`} />
          </li>
        ))}
        {shown.some((row) => !raised(row)) && <li className="rankings-head" aria-hidden="true"><span>Net</span><span>Games</span></li>}
      </ol>
      <Pager page={page} count={count} onTurn={turn} label="Contributor pages" />
    </>
  );
}

/** Where the country stands among countries in each mode, strongest first. */
export function ModeStrength({ modes }: { modes: ModeSummary[] }) {
  // Share of the other ranked countries that sit below this one.
  const standing = (mode: ModeSummary) => mode.rank === null ? -1 : mode.rankedCount > 1 ? (mode.rankedCount - mode.rank) / (mode.rankedCount - 1) : 1;
  const sorted = [...modes].sort((a, b) => standing(b) - standing(a) || b.rating - a.rating);
  return (
    <ul className="st-strength">
      {sorted.map((mode) => (
        <li key={mode.mode}>
          <div>
            <span><ModeIcon mode={mode.mode} /> {modeLabel(mode.mode)}</span>
            <span className="st-muted">
              {mode.rank === null ? "No games yet" : <><strong>Rank {formatNumber(mode.rank)} of {formatNumber(mode.rankedCount)}</strong> · {formatNumber(mode.rating)}</>}
              {mode.rank !== null && isProvisional(mode.games) && <> <Badge>Provisional</Badge></>}
            </span>
          </div>
          <div className="st-track" aria-hidden="true">
            {mode.rank !== null && <span className="st-bar" style={{ width: `${Math.max(2, standing(mode) * 100)}%` }} data-tip={`${modeLabel(mode.mode)}\nAhead of ${plural(mode.rankedCount - mode.rank, "country", "countries")}`} />}
            {mode.rank !== null && <span className="st-bar-rest" style={{ left: `${Math.max(2, standing(mode) * 100)}%` }} data-tip={`${modeLabel(mode.mode)}\nBehind ${plural(mode.rank - 1, "country", "countries")}`} />}
          </div>
        </li>
      ))}
    </ul>
  );
}
