"use client";

import { FireIcon } from "@phosphor-icons/react";
import { useStreaks } from "@/lib/use-streaks";

/** The day streak on the home stats card. Not a control: the card around it is the link. */
export default function StreakChip({ playerId }: { playerId: string | null }) {
  const { data } = useStreaks(playerId);
  if (!data?.day.current) return null;
  const { current, playedToday } = data.day;
  return (
    <p className={`streak-chip${playedToday ? "" : " streak-chip-open"}`}>
      <FireIcon className="icon" weight={playedToday ? "fill" : "bold"} aria-hidden="true" />
      <strong aria-hidden="true">{current}</strong>
      {!playedToday && <span aria-hidden="true">Play today to keep it</span>}
      <span className="visually-hidden">{`${current}-day streak${playedToday ? ", today is done" : ", play today to keep it"}`}</span>
    </p>
  );
}
