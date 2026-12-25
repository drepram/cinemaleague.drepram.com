"use client";

import { RANGE_OPTIONS } from "@/lib/stats-format";
import type { StatsRange } from "@/lib/stats-types";

/** Date range keys. The category is picked on the mode keys. */
export function FilterBar({ range, onRangeChange }: { range: StatsRange; onRangeChange: (range: StatsRange) => void }) {
  return (
    <div className="st-filters">
      <div className="st-ranges" role="group" aria-label="Date range">
        {RANGE_OPTIONS.map((option) => (
          <button key={option.id} type="button" className="button button-small" aria-pressed={range === option.id} onClick={() => onRangeChange(option.id)}>{option.label}</button>
        ))}
      </div>
    </div>
  );
}
