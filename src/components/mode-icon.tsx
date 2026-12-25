"use client";

import { FilmSlateIcon, FilmStripIcon, GlobeHemisphereWestIcon, HourglassMediumIcon, MegaphoneIcon, SketchLogoIcon, type Icon } from "@phosphor-icons/react";
import type { GameMode } from "@/lib/game";

const icons: Record<GameMode, Icon> = {
  mixed: FilmStripIcon,
  "deep-cuts": SketchLogoIcon,
  mainstream: FilmSlateIcon,
  arthouse: MegaphoneIcon,
  world: GlobeHemisphereWestIcon,
  cinephile: HourglassMediumIcon,
};

export default function ModeIcon({ mode }: { mode: GameMode }) {
  const ModeSymbol = icons[mode];
  return <ModeSymbol className="icon" weight="fill" aria-hidden="true" />;
}
