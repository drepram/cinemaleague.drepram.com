"use client";

import { useEffect } from "react";
import { useApi } from "@/lib/api";
import type { PlayerStreaks } from "@/lib/stats-types";
import { recallPlayedDay, refetchWait, withPlayedDay } from "@/lib/streaks";

/** A player's streaks, fetched again when the UTC day ends. Pass null while the player is not known. */
export function useStreaks(playerId: string | null) {
  const state = useApi<PlayerStreaks>(playerId ? `/v1/players/${playerId}/streaks` : null);
  const { retry, status } = state;
  const resetsAt = state.data?.day.resetsAt;

  useEffect(() => {
    // `status` re-arms the timer after each answer, including a failed one or one for the same day.
    if (!resetsAt || status === "loading") return;
    const timer = window.setTimeout(retry, refetchWait(resetsAt, Date.now()));
    return () => window.clearTimeout(timer);
  }, [resetsAt, status, retry]);

  const data = state.data && playerId ? { ...state.data, day: withPlayedDay(state.data.day, recallPlayedDay(playerId)) } : null;
  return { ...state, data };
}
