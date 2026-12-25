"use client";

import { SquaresFourIcon } from "@phosphor-icons/react";
import ModeIcon from "@/components/mode-icon";
import { modes, type GameMode } from "@/lib/game";

/** The six category keys from the home page. `detail` adds a line under each name; `all` adds a key for every category before them. */
export default function ModeKeys({ selected, onSelect, detail, all, label = "Category" }: {
  selected: GameMode | "all";
  onSelect: (mode: GameMode) => void;
  all?: { onSelect: () => void };
  detail?: (mode: GameMode) => React.ReactNode;
  label?: string;
}) {
  return (
    <div className={`mode-grid ${all ? "mode-grid-all" : ""}`} role="group" aria-label={label}>
      {all && (
        <button className="mode-card" type="button" aria-pressed={selected === "all"} onClick={all.onSelect}>
          <SquaresFourIcon className="icon" weight="fill" aria-hidden="true" />
          <strong>All Categories</strong>
        </button>
      )}
      {modes.map((mode) => (
        <button className="mode-card" type="button" key={mode.id} aria-pressed={selected === mode.id} onClick={() => onSelect(mode.id)}>
          <ModeIcon mode={mode.id} />
          <strong>{mode.name}</strong>
          {detail?.(mode.id)}
        </button>
      ))}
    </div>
  );
}
