"use client";

import { useState } from "react";
import { modes, type GameMode } from "@/lib/game";
import { formatDate, formatNumber, formatShortDate, linearScale, modeLabel } from "@/lib/stats-format";
import type { RankHistory } from "@/lib/stats-types";
import { COLORS } from "./rating-lines";
import { EmptyState } from "./states";
import { useWidth } from "./use-width";

const PAD = { top: 12, right: 14, bottom: 26, left: 46 };

/** Rank day by day, first place at the top. Hover, tap, or focus and use the arrow keys. */
export function RankChart({ histories, empty, height = 220 }: { histories: RankHistory[]; empty: string; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  if (!histories.length) return <EmptyState title="No rank yet">{empty}</EmptyState>;

  // The same order as the category keys.
  const order = (mode: GameMode) => modes.findIndex((item) => item.id === mode);
  const series = [...histories].sort((a, b) => order(a.mode) - order(b.mode)).map((history) => ({
    mode: history.mode,
    color: COLORS[history.mode],
    points: history.points.map((point) => ({ ...point, time: Date.parse(point.at) })),
  }));
  const times = [...new Set(series.flatMap((line) => line.points.map((point) => point.time)))].sort((a, b) => a - b);
  const first = times[0];
  const last = times[times.length - 1];
  const worst = Math.max(2, ...series.flatMap((line) => line.points.map((point) => point.rank)));
  // Whole places only, and first place is always marked.
  const ticks = [...new Set([0, 1, 2, 3].map((step) => Math.round(1 + ((worst - 1) * step) / 3)))];
  const plotWidth = Math.max(1, width - PAD.left - PAD.right);
  const x = linearScale([first, last > first ? last : first + 1], [PAD.left, PAD.left + plotWidth]);
  const y = linearScale([1, worst], [PAD.top, height - PAD.bottom]);

  const current = active === null || active >= times.length ? null : active;
  const time = current === null ? null : times[current];
  const reading = time === null ? [] : series.flatMap((line) => {
    const point = line.points.findLast((item) => item.time <= time);
    return point ? [{ ...line, point }] : [];
  }).sort((a, b) => a.point.rank - b.point.rank);
  const place = (point: { rank: number; of: number }) => `#${formatNumber(point.rank)} of ${formatNumber(point.of)}`;

  const onKeyDown = (event: React.KeyboardEvent) => {
    const end = times.length - 1;
    const next = event.key === "ArrowLeft" ? (current === null ? end : Math.max(0, current - 1))
      : event.key === "ArrowRight" ? (current === null ? end : Math.min(end, current + 1))
      : event.key === "Home" ? 0
      : event.key === "End" ? end
      : event.key === "Escape" ? null : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };

  const onPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const at = event.clientX - event.currentTarget.getBoundingClientRect().left;
    let nearest = 0;
    for (let index = 1; index < times.length; index += 1) {
      if (Math.abs(x(times[index]) - at) < Math.abs(x(times[nearest]) - at)) nearest = index;
    }
    setActive(nearest);
  };

  return (
    <figure className="st-chart">
      <figcaption>
        <span>{series.length > 1 ? "Rank by category" : `${modeLabel(series[0].mode)} rank · now`} {series.length === 1 && <strong>{place(series[0].points[series[0].points.length - 1])}</strong>}</span>
      </figcaption>
      {series.length > 1 && (
        <ul className="st-legend">
          {series.map((line) => (
            <li key={line.mode}><i style={{ background: line.color }} aria-hidden="true" />{modeLabel(line.mode)} <strong>#{formatNumber(line.points[line.points.length - 1].rank)}</strong></li>
          ))}
        </ul>
      )}
      <div
        ref={ref}
        className="st-plot"
        style={{ height }}
        tabIndex={0}
        role="group"
        aria-label={`Rank from ${formatDate(new Date(first).toISOString())} to ${formatDate(new Date(last).toISOString())}. Use left and right arrow keys to read it over time.`}
        onPointerMove={onPointer}
        onPointerDown={onPointer}
        onPointerLeave={(event) => { if (event.pointerType === "mouse") setActive(null); }}
        onFocus={() => setActive((value) => value ?? times.length - 1)}
        onBlur={() => setActive(null)}
        onKeyDown={onKeyDown}
      >
        {width > 0 && (
          <svg width={width} height={height} aria-hidden="true">
            {ticks.map((tick) => (
              <g key={tick}>
                <line className="st-grid" x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} />
                <text x={PAD.left - 8} y={y(tick) + 4} textAnchor="end">#{formatNumber(tick)}</text>
              </g>
            ))}
            <text x={PAD.left} y={height - 6}>{formatShortDate(new Date(first).toISOString())}</text>
            {last > first && <text x={width - PAD.right} y={height - 6} textAnchor="end">{formatShortDate(new Date(last).toISOString())}</text>}
            {series.map((line) => {
              const end = line.points[line.points.length - 1];
              return (
                <g key={line.mode}>
                  <path className="st-series" stroke={line.color} d={line.points.map((point, index) => `${index ? "L" : "M"}${x(point.time).toFixed(1)},${y(point.rank).toFixed(1)}`).join("")} />
                  <circle className="st-series-dot" fill={line.color} cx={x(end.time)} cy={y(end.rank)} r={4} />
                </g>
              );
            })}
            {time !== null && <line className="st-crosshair" x1={x(time)} x2={x(time)} y1={PAD.top} y2={height - PAD.bottom} />}
          </svg>
        )}
        {time !== null && width > 0 && (
          <div className="st-tooltip" aria-hidden="true" style={width < 480
            // No room beside the line on a phone, so it sits at the far side from it.
            ? (x(time) > width / 2 ? { left: 0 } : { right: 0 })
            : x(time) > width / 2 ? { right: width - x(time) + 10 } : { left: x(time) + 10 }}>
            <span className="st-muted">{formatDate(new Date(time).toISOString())}</span>
            {reading.map((line) => (
              <span className="st-reading" key={line.mode}><i style={{ background: line.color }} />{modeLabel(line.mode)} <strong>{place(line.point)}</strong></span>
            ))}
          </div>
        )}
        <span className="st-sr" aria-live="polite">{time === null ? "" : `${formatDate(new Date(time).toISOString())}: ${reading.map((line) => `${modeLabel(line.mode)} ${place(line.point)}`).join(", ")}`}</span>
      </div>
    </figure>
  );
}
