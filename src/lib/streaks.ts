import type { MatchPage, PlayerStreaks } from "@/lib/stats-types";

export const DAY_MILESTONES = [3, 7, 14, 30, 50, 100, 365];

export function nextMilestone(days: number) {
  return DAY_MILESTONES.find((milestone) => milestone > days) ?? null;
}

/**
 * The API caches match history for 20 seconds. `playedDay` is the UTC day of a ranked match this browser
 * knows was completed and not forfeited, so a response that does not count it yet can be brought up to date.
 * Today's `matches` stays 0 there, because how many were played is not known.
 */
export function withPlayedDay(day: PlayerStreaks["day"], playedDay: string | null): PlayerStreaks["day"] {
  const today = day.days[day.days.length - 1]?.day;
  if (day.playedToday || !today || playedDay !== today) return day;
  const current = day.current + 1;
  return { ...day, playedToday: true, current, best: Math.max(day.best, current) };
}

/**
 * How long to wait before asking again for the next UTC day. A device clock that runs ahead reaches
 * `resetsAt` before the server does and gets the same answer, so then ask again once a minute.
 */
export function refetchWait(resetsAt: string, now: number) {
  const left = Date.parse(resetsAt) - now;
  // Capped at a day: a clock far behind would overflow the timer, which then fires at once.
  return left > 0 ? Math.min(left + 1000, 86_400_000) : 60_000;
}

export type MatchStreak = {
  /** UTC day the match was completed. */
  day: string;
  /** Wins in a row ending with this match; 0 if it was not a win. */
  wins: number;
  /** There are more wins than the page shows. */
  winsCapped: boolean;
};

/**
 * What one ranked match did, from the match list (newest first, not cached).
 * null if the match is not in it, or was forfeited by this player.
 */
export function matchStreak(page: MatchPage, matchId: string): MatchStreak | null {
  const ranked = page.matches.filter((match) => match.rated);
  const index = ranked.findIndex((match) => match.id === matchId);
  if (index < 0 || ranked[index].forfeit === "self") return null;
  const since = ranked.slice(index);
  const end = since.findIndex((match) => match.result !== "win");
  return {
    day: ranked[index].completedAt.slice(0, 10),
    wins: end < 0 ? since.length : end,
    winsCapped: end < 0 && page.total > page.matches.length,
  };
}

/** The short line for the result screen, or null when there is nothing certain to say. */
export function resultStreakLine(match: MatchStreak, day: PlayerStreaks["day"]) {
  const parts: string[] = [];
  // Only while the day of the match is still today.
  if (day.days[day.days.length - 1]?.day === match.day) {
    const { current } = withPlayedDay(day, match.day);
    parts.push(`Day streak: ${current} ${current === 1 ? "day" : "days"}`);
  }
  if (match.wins >= 2) parts.push(`${match.wins}${match.winsCapped ? "+" : ""} wins in a row`);
  return parts.length ? parts.join(" · ") : null;
}

const PLAYED_KEY = "cinema-league-played-day";

export function rememberPlayedDay(playerId: string, day: string) {
  try { window.localStorage.setItem(PLAYED_KEY, `${playerId.toLowerCase()} ${day}`); } catch { /* Storage can be blocked. */ }
}

export function recallPlayedDay(playerId: string) {
  try {
    const [id, day] = window.localStorage.getItem(PLAYED_KEY)?.split(" ") ?? [];
    return id === playerId.toLowerCase() ? day : null;
  } catch {
    return null;
  }
}
