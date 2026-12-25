"use client";

import { useState } from "react";
import { formatDate, formatMonth, formatShortDate, heatLevel, heatmapWeeks, plural, type HeatDay } from "@/lib/stats-format";
import { useWidth } from "./use-width";

const LABEL_WIDTH = 30;
const GAP = 3;
const DAY_LABELS = ["Mon", "", "Wed", "", "Fri", "", "Sun"];

/** Matches per UTC day. Up to 53 weeks as space allows; 12 weeks on narrow screens. */
export function ActivityHeatmap({ activity, today }: { activity: HeatDay[]; /** Defaults to now. */ today?: Date }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<string | null>(null);
  const count = width < 560 ? 12 : Math.min(53, Math.floor((width - LABEL_WIDTH) / (11 + GAP)));
  const cell = Math.max(11, Math.min(20, Math.floor((width - LABEL_WIDTH) / count) - GAP));
  const weeks = heatmapWeeks(activity, count, today ?? new Date());
  const days = weeks.flat().filter((day): day is HeatDay => day !== null);
  const played = days.filter((day) => day.matches > 0);
  const total = played.reduce((sum, day) => sum + day.matches, 0);
  const max = Math.max(0, ...played.map((day) => day.matches));
  const summary = `${plural(total, "match", "matches")} on ${plural(played.length, "day")} in the last ${count} weeks`;
  const selected = days.find((day) => day.date === active);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") return setActive(null);
    const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[event.key];
    if (!step) return;
    event.preventDefault();
    const from = days.findIndex((day) => day.date === active);
    const next = from < 0 ? days.length - 1 : Math.max(0, Math.min(days.length - 1, from + step));
    setActive(days[next].date);
  };

  return (
    <figure className="st-chart">
      <figcaption>
        <span aria-live="polite">{selected ? <><strong>{formatDate(selected.date)}</strong> · {plural(selected.matches, "match", "matches")}</> : summary}</span>
      </figcaption>
        <div ref={ref}>
          {width > 0 && (
            <div className="st-heat" tabIndex={0} role="group" aria-label={`Activity calendar. ${summary}. Use the arrow keys to read each day.`} onKeyDown={onKeyDown} onFocus={() => setActive((value) => value ?? days[days.length - 1]?.date ?? null)} onBlur={() => setActive(null)} style={{ gap: GAP }}>
              <div className="st-heat-days" aria-hidden="true" style={{ width: LABEL_WIDTH - GAP, gap: GAP }}>
                <span style={{ height: 16 }} />
                {DAY_LABELS.map((label, index) => <span key={index} style={{ height: cell }}>{label}</span>)}
              </div>
              {weeks.map((week, index) => {
                const monday = week[0]!;
                const newMonth = index > 0 && monday.date.slice(5, 7) !== weeks[index - 1][0]!.date.slice(5, 7);
                return (
                  <div key={monday.date} className="st-heat-week" aria-hidden="true" style={{ width: cell, gap: GAP }}>
                    <span className="st-heat-month">{newMonth && index < weeks.length - 1 ? formatMonth(monday.date) : ""}</span>
                    {week.map((day, dayIndex) => day ? (
                      <span
                        key={day.date}
                        className={`st-cell st-heat-${heatLevel(day.matches, max)}${day.date === active ? " st-cell-active" : ""}`}
                        style={{ height: cell }}
                        data-tip={`${formatShortDate(day.date)}: ${plural(day.matches, "match", "matches")}`}
                        onPointerEnter={() => setActive(day.date)}
                        onPointerDown={() => setActive(day.date)}
                      />
                    ) : <span key={dayIndex} style={{ height: cell }} />)}
                  </div>
                );
              })}
            </div>
          )}
          <p className="st-heat-key" aria-hidden="true">Fewer {[0, 1, 2, 3, 4].map((level) => <i key={level} className={`st-heat-${level}`} />)} More</p>
        </div>
    </figure>
  );
}
