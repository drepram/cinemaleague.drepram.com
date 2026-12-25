"use client";

import { useState } from "react";
import { guestFrom } from "@/lib/countries";
import { formatDate, formatNumber, formatShortDate, formatSigned, linearScale, modeLabel, nearestIndex, niceTicks, RESULT_LABEL } from "@/lib/stats-format";
import type { RatingHistory, RatingPoint } from "@/lib/stats-types";
import { CountryFlag } from "./links";
import { EmptyState } from "./states";
import { useWidth } from "./use-width";

const PAD = { top: 26, right: 14, bottom: 26, left: 46 };

const describe = (point: RatingPoint) => `${formatDate(point.at)}: ${formatNumber(point.rating)}, ${formatSigned(point.delta)}, ${RESULT_LABEL[point.result].toLowerCase()} ${point.opponent.guest ? `against ${guestFrom(point.opponent.country.code, point.opponent.country.name).replace(/^A/, "a")}` : `against ${point.opponent.handle}`}`;

/** Elo after each match, evenly spaced, oldest first. Hover, tap, or focus and use the arrow keys. */
export function RatingChart({ history, height = 240 }: { history: RatingHistory; height?: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const { points, start, peak, low, mode } = history;

  if (!points.length) return <EmptyState title="No rated matches yet">The chart starts with the first rated match in {modeLabel(mode)}.</EmptyState>;

  const values = [start, ...points.map((point) => point.rating)];
  const ticks = niceTicks(Math.min(...values, low?.rating ?? start), Math.max(...values, peak?.rating ?? start), 4);
  const plotWidth = Math.max(1, width - PAD.left - PAD.right);
  const x = linearScale([0, values.length - 1], [PAD.left, PAD.left + plotWidth]);
  const y = linearScale([ticks[0], ticks[ticks.length - 1]], [height - PAD.bottom, PAD.top]);
  const line = values.map((value, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(value).toFixed(1)}`).join("");

  // `index` counts points; values has the starting rating in front.
  const current = active === null || active >= points.length ? null : active;
  const point = current === null ? null : points[current];

  let peakIndex = peak ? points.findIndex((item) => item.at === peak.at) : -1;
  if (peak && peakIndex < 0) peakIndex = points.findIndex((item) => item.at.slice(0, 10) >= peak.at.slice(0, 10));
  const peakX = peakIndex >= 0 ? x(peakIndex + 1) : 0;
  const peakAnchor = peakX < PAD.left + 40 ? "start" : peakX > width - 50 ? "end" : "middle";

  const onKeyDown = (event: React.KeyboardEvent) => {
    const last = points.length - 1;
    const from = current ?? last;
    const next = event.key === "ArrowLeft" ? (current === null ? last : Math.max(0, from - 1))
      : event.key === "ArrowRight" ? Math.min(last, current === null ? last : from + 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : event.key === "Escape" ? null : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next);
  };

  const onPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setActive(Math.max(0, nearestIndex(event.clientX - box.left, PAD.left, PAD.left + plotWidth, values.length) - 1));
  };

  return (
    <figure className="st-chart">
      <figcaption>
        <span>{modeLabel(mode)} rating · now <strong>{formatNumber(points[points.length - 1].rating)}</strong></span>
      </figcaption>
        <div
          ref={ref}
          className="st-plot"
          style={{ height }}
          tabIndex={0}
          role="group"
          aria-label={`${modeLabel(mode)} rating over ${points.length} matches, from ${start} to ${points[points.length - 1].rating}. Use left and right arrow keys to read each match.`}
          onPointerMove={onPointer}
          onPointerDown={onPointer}
          onPointerLeave={(event) => { if (event.pointerType === "mouse") setActive(null); }}
          onFocus={() => setActive((value) => value ?? points.length - 1)}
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
              <text x={PAD.left} y={height - 6}>{formatShortDate(points[0].at)}</text>
              {points.length > 1 && <text x={width - PAD.right} y={height - 6} textAnchor="end">{formatShortDate(points[points.length - 1].at)}</text>}
              <path className="st-line" d={line} />
              {point && <line className="st-crosshair" x1={x(current! + 1)} x2={x(current! + 1)} y1={PAD.top} y2={height - PAD.bottom} />}
              <circle className="st-dot" cx={x(values.length - 1)} cy={y(values[values.length - 1])} r={4} />
              {peak && peakIndex >= 0 && (
                <g>
                  <circle className="st-peak" cx={peakX} cy={y(peak.rating)} r={5} />
                  <text className="st-strong" x={peakX} y={y(peak.rating) - 10} textAnchor={peakAnchor}>Peak {formatNumber(peak.rating)}</text>
                </g>
              )}
              {point && <circle className="st-dot" cx={x(current! + 1)} cy={y(point.rating)} r={5} />}
            </svg>
          )}
          {point && width > 0 && (
            <div className="st-tooltip" aria-hidden="true" style={x(current! + 1) > width / 2 ? { right: width - x(current! + 1) + 10 } : { left: x(current! + 1) + 10 }}>
              <strong>{formatNumber(point.rating)} <span className={point.delta > 0 ? "st-up" : point.delta < 0 ? "st-down" : undefined}>{formatSigned(point.delta)}</span></strong>
              <span>{RESULT_LABEL[point.result]} · <CountryFlag country={point.opponent.country.code} decorative /> {point.opponent.guest ? guestFrom(point.opponent.country.code, point.opponent.country.name) : point.opponent.handle}</span>
              <span className="st-muted">{formatDate(point.at)}</span>
            </div>
          )}
          <span className="st-sr" aria-live="polite">{point ? describe(point) : ""}</span>
        </div>
    </figure>
  );
}
