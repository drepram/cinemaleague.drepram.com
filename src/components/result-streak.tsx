"use client";

import { FireIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { apiGet } from "@/lib/api";
import type { MatchPage, PlayerStreaks } from "@/lib/stats-types";
import { matchStreak, rememberPlayedDay, resultStreakLine } from "@/lib/streaks";

/** One line on the result of a ranked match. Stays empty unless both answers arrive and include it. */
export default function ResultStreak({ playerId, matchId }: { playerId: string; matchId: string }) {
  const [line, setLine] = useState<{ matchId: string; text: string } | null>(null);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      const match = matchStreak(await apiGet<MatchPage>(`/v1/players/${playerId}/matches?type=ranked&limit=100`), matchId);
      if (!match) return;
      // Kept even if the player has already moved on: the cached streaks may not count this match yet.
      rememberPlayedDay(playerId, match.day);
      const { day } = await apiGet<PlayerStreaks>(`/v1/players/${playerId}/streaks`);
      const text = resultStreakLine(match, day);
      if (!stopped && text) setLine({ matchId, text });
    };
    // The line is an extra: without it the result is complete.
    load().catch(() => {});
    return () => { stopped = true; };
  }, [playerId, matchId]);

  if (line?.matchId !== matchId) return null;
  return <p className="result-streak" role="status"><FireIcon className="icon" weight="fill" aria-hidden="true" />{line.text}</p>;
}
