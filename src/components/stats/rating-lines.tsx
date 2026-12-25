"use client";

import { useState } from "react";
import { formatDate, formatNumber, formatShortDate, linearScale, modeLabel, niceTicks } from "@/lib/stats-format";
import type { RatingHistory } from "@/lib/stats-types";
import { modes, type GameMode } from "@/lib/game";
import { EmptyState } from "./states";
import { useWidth } from "./use-width";

const PAD = { top: 12, right: 14, bottom: 26, left: 46 };

// Fixed per category, so a filter never repaints a line. Checked for colour-blind separation on the chart panel.
export const COLORS: Record<GameMode, string> = {
  mixed: "#3987e5",
  "deep-cuts": "#d95926",
  mainstream: "#199e70",
  arthouse: "#c98500",
  world: "#d55181",
  cinephile: "#9085e9",
};

/** Every category's Elo on one time axis. Hover, tap, or focus and use the arrow keys. */
export function RatingLines({ histories, height = 280 }: { histories: RatingHistory[]; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  if (!histories.length) return <EmptyState title="No rated matches yet">The chart starts with the first rated match.</EmptyState>;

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
  const ratings = series.flatMap((line) => line.points.map((point) => point.rating));
  const ticks = niceTicks(Math.min(...ratings), Math.max(...ratings), 4);
  const plotWidth = Math.max(1, width - PAD.left - PAD.right);
  const x = linearScale([first, last > first ? last : first + 1], [PAD.left, PAD.left + plotWidth]);
  const y = linearScale([ticks[0], ticks[ticks.length - 1]], [height - PAD.bottom, PAD.top]);

  const current = active === null || active >= times.length ? null : active;
  const time = current === null ? null : times[current];
  // Each category's rating as it stood at that moment.
  const reading = time === null ? [] : series.flatMap((line) => {
    const point = line.points.findLast((item) => item.time <= time);
    return point ? [{ ...line, point }] : [];
  }).sort((a, b) => b.point.rating - a.point.rating);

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
        <span>Rating by category</span>
      </figcaption>
      <ul className="st-legend">
        {series.map((line) => (
          <li key={line.mode}><i style={{ background: line.color }} aria-hidden="true" />{modeLabel(line.mode)} <strong>{formatNumber(line.points[line.points.length - 1].rating)}</strong></li>
        ))}
      </ul>
        <div
          ref={ref}
          className="st-plot"
          style={{ height }}
          tabIndex={0}
          role="group"
          aria-label={`Ratings in ${series.length} categories from ${formatDate(new Date(first).toISOString())} to ${formatDate(new Date(last).toISOString())}. Use left and right arrow keys to read them over time.`}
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
                  <text x={PAD.left - 8} y={y(tick) + 4} textAnchor="end">{formatNumber(tick)}</text>
                </g>
              ))}
              <text x={PAD.left} y={height - 6}>{formatShortDate(new Date(first).toISOString())}</text>
              {last > first && <text x={width - PAD.right} y={height - 6} textAnchor="end">{formatShortDate(new Date(last).toISOString())}</text>}
              {series.map((line) => {
                const end = line.points[line.points.length - 1];
                return (
                  <g key={line.mode}>
                    <path className="st-series" stroke={line.color} d={line.points.map((point, index) => `${index ? "L" : "M"}${x(point.time).toFixed(1)},${y(point.rating).toFixed(1)}`).join("")} />
                    <circle className="st-series-dot" fill={line.color} cx={x(end.time)} cy={y(end.rating)} r={4} />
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
                <span className="st-reading" key={line.mode}><i style={{ background: line.color }} />{modeLabel(line.mode)} <strong>{formatNumber(line.point.rating)}</strong></span>
              ))}
            </div>
          )}
          <span className="st-sr" aria-live="polite">{time === null ? "" : `${formatDate(new Date(time).toISOString())}: ${reading.map((line) => `${modeLabel(line.mode)} ${line.point.rating}`).join(", ")}`}</span>
        </div>
    </figure>
  );
}
