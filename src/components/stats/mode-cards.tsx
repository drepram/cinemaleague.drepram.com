"use client";

import ModeKeys from "@/components/mode-keys";
import { formatNumber, isProvisional } from "@/lib/stats-format";
import type { ModeSummary, StatsMode } from "@/lib/stats-types";

/** A key for all categories, then the home page's category keys, each with its rating. */
export function ModeCards({ modes: summaries, selected, onSelect }: { modes: ModeSummary[]; selected: StatsMode; onSelect: (mode: StatsMode) => void }) {
  return (
    <ModeKeys
      label="Ratings by category"
      selected={selected}
      onSelect={onSelect}
      all={{ onSelect: () => onSelect("all") }}
      detail={(mode) => {
        const summary = summaries.find((item) => item.mode === mode);
        if (!summary?.games) return <span className="st-key-rating st-key-none">No games</span>;
        return <span className="st-key-rating" title={isProvisional(summary.games) ? "Provisional: few games so far" : undefined}>{formatNumber(summary.rating)}{isProvisional(summary.games) ? "?" : ""}</span>;
      }}
    />
  );
}
