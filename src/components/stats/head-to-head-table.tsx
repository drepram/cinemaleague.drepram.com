"use client";

import { Fragment, useState } from "react";
import { formatDate, formatNumber, formatRate, formatSigned, plural, SAMPLE, scoreRate, sortHeadToHead, type HeadToHeadSort, type SortDirection } from "@/lib/stats-format";
import type { HeadToHead } from "@/lib/stats-types";
import Pager from "@/components/pager";
import { CountryLink } from "./links";
import { EmptyState } from "./states";

const columns: { id: HeadToHeadSort; label: string; wide: boolean }[] = [
  { id: "country", label: "Country", wide: false },
  { id: "matches", label: "Matches", wide: false },
  { id: "rate", label: "Score rate", wide: true },
  { id: "points", label: "Points", wide: true },
  { id: "net", label: "Net rating", wide: true },
  { id: "last", label: "Last played", wide: true },
];

const tone = (value: number) => value > 0 ? "st-up" : value < 0 ? "st-down" : undefined;

/** Record against each opponent country. On narrow screens each row is two lines and expands. */
export function HeadToHeadTable({ rows, onSelect, selected = null, pageSize = 10 }: {
  rows: HeadToHead[];
  /** Filter the match list by opponent code; null clears it. */
  onSelect?: (code: string | null) => void;
  selected?: string | null;
  pageSize?: number;
}) {
  const [sort, setSort] = useState<{ by: HeadToHeadSort; direction: SortDirection }>({ by: "matches", direction: "desc" });
  const [open, setOpen] = useState<string | null>(null);
  const [turned, setTurned] = useState(1);
  if (!rows.length) return <EmptyState title="No opponents yet">Rated matches against other countries show up here.</EmptyState>;

  const sorted = sortHeadToHead(rows, sort.by, sort.direction);
  const pages = Math.ceil(sorted.length / pageSize);
  // A filter can leave fewer pages than the one being read.
  const page = Math.min(turned, pages);
  const shown = sorted.slice((page - 1) * pageSize, page * pageSize);
  const sortBy = (by: HeadToHeadSort) => setSort((current) => ({ by, direction: current.by === by ? (current.direction === "asc" ? "desc" : "asc") : by === "country" ? "asc" : "desc" }));
  const filterButton = (row: HeadToHead, label: string) => onSelect && (
    <button type="button" className="button button-small" aria-pressed={selected === row.opponent.code} aria-label={`Show matches against ${row.opponent.name}`} onClick={() => onSelect(selected === row.opponent.code ? null : row.opponent.code)}>{selected === row.opponent.code ? "Showing" : label}</button>
  );


  return (
    <div className="st-h2h">
      <label className="st-h2h-sort">
        Sort by
        <select value={sort.by} onChange={(event) => { const by = event.target.value as HeadToHeadSort; setSort({ by, direction: by === "country" ? "asc" : "desc" }); }}>
          {columns.map((column) => <option key={column.id} value={column.id}>{column.label}</option>)}
        </select>
      </label>
      <table className="st-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.id} scope="col" className={`${column.wide ? "st-wide" : ""}${column.id === "country" ? "" : " st-num"}`} aria-sort={sort.by === column.id ? (sort.direction === "asc" ? "ascending" : "descending") : "none"}>
                <button type="button" onClick={() => sortBy(column.id)}>{column.label}<span aria-hidden="true">{sort.by === column.id ? (sort.direction === "asc" ? " ↑" : " ↓") : ""}</span></button>
              </th>
            ))}
            {onSelect && <th scope="col" className="st-wide"><span className="st-sr">Filter matches</span></th>}
            <th scope="col" className="st-narrow"><span className="st-sr">Details</span></th>
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => {
            const low = row.matches < SAMPLE.headToHead;
            const rate = formatRate(scoreRate(row), row.matches, SAMPLE.headToHead);
            const rateTitle = low ? `Needs ${SAMPLE.headToHead} matches` : undefined;
            const record = `${row.wins}W ${row.draws}D ${row.losses}L`;
            const expanded = open === row.opponent.code;
            const detailId = `st-h2h-${row.opponent.code}`;
            return (
              <Fragment key={row.opponent.code}>
                <tr className={selected === row.opponent.code ? "st-selected" : undefined}>
                  <th scope="row">
                    <CountryLink country={row.opponent} />
                    <span className="st-h2h-line">{record}{low ? "" : <> · {rate}<span className="st-sr"> score rate</span></>} · <span className={tone(row.netRating)}>{formatSigned(row.netRating)} rating</span></span>
                  </th>
                  <td className="st-num">{formatNumber(row.matches)}<span className="st-sub st-narrow-only">{row.matches === 1 ? "match" : "matches"}</span><span className="st-sub st-wide-only">{record}</span>{row.distinctPlayers !== undefined && <span className="st-sub st-wide-only">{plural(row.distinctPlayers, "player")}</span>}</td>
                  <td className={`st-num st-wide${low ? " st-muted" : ""}`} data-tip={rateTitle}>{rate}{low && <span className="st-sr"> {rateTitle}</span>}</td>
                  <td className="st-num st-wide">{formatNumber(row.pointsFor)}<span className="st-sub">{formatNumber(row.pointsAgainst)} against</span></td>
                  <td className={`st-num st-wide ${tone(row.netRating) ?? ""}`}>{formatSigned(row.netRating)}</td>
                  <td className="st-num st-wide">{formatDate(row.lastPlayedAt)}</td>
                  {onSelect && <td className="st-wide">{filterButton(row, "Matches")}</td>}
                  <td className="st-narrow">
                    <button type="button" className="st-expand" aria-expanded={expanded} aria-controls={expanded ? detailId : undefined} aria-label={`Details for ${row.opponent.name}`} onClick={() => setOpen(expanded ? null : row.opponent.code)}><span aria-hidden="true">{expanded ? "−" : "+"}</span></button>
                  </td>
                </tr>
                {expanded && (
                  <tr className="st-h2h-detail st-narrow" id={detailId}>
                    <td colSpan={3}>
                      <dl>
                        <div><dt>Score rate</dt><dd>{low ? `Needs ${SAMPLE.headToHead} matches` : rate}</dd></div>
                        <div><dt>Points</dt><dd>{formatNumber(row.pointsFor)} for, {formatNumber(row.pointsAgainst)} against</dd></div>
                        <div><dt>Right answers</dt><dd>{formatNumber(row.correctFor)} for, {formatNumber(row.correctAgainst)} against</dd></div>
                        <div><dt>Net rating</dt><dd>{formatSigned(row.netRating)}</dd></div>
                        <div><dt>Last played</dt><dd>{formatDate(row.lastPlayedAt)}</dd></div>
                        {row.distinctPlayers !== undefined && <div><dt>Players involved</dt><dd>{plural(row.distinctPlayers, "player")}</dd></div>}
                      </dl>
                      {filterButton(row, "Show matches")}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <Pager page={page} count={pages} onTurn={setTurned} label="Head-to-head pages" />
    </div>
  );
}
