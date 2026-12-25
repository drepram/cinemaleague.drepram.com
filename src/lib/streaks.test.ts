import { describe, expect, it } from "vitest";
import type { MatchPage, MatchSummary, PlayerStreaks } from "./stats-types";
import { matchStreak, nextMilestone, refetchWait, resultStreakLine, withPlayedDay } from "./streaks";

const day = (over: Partial<PlayerStreaks["day"]> = {}): PlayerStreaks["day"] => ({
  current: 3, best: 3, playedToday: false, days: [{ day: "2026-01-02", matches: 0 }], resetsAt: "2026-01-03T00:00:00.000Z", ...over,
});
const match = (id: string, result: "win" | "loss", over: Partial<MatchSummary> = {}) =>
  ({ id, result, rated: true, forfeit: null, completedAt: "2026-01-02T10:00:00.000Z", ...over }) as MatchSummary;
const page = (matches: MatchSummary[], total = matches.length): MatchPage => ({ matches, total, page: 1, pageSize: 100 });

describe("nextMilestone", () => {
  it("is the first milestone above the streak", () => {
    expect([0, 3, 6, 100, 365].map(nextMilestone)).toEqual([3, 7, 7, 365, null]);
  });
});

describe("withPlayedDay", () => {
  it("adds today to a response that does not count it yet", () => {
    expect(withPlayedDay(day(), "2026-01-02")).toMatchObject({ current: 4, best: 4, playedToday: true });
  });
  it("leaves a response that already counts it, or another day", () => {
    expect(withPlayedDay(day({ playedToday: true }), "2026-01-02").current).toBe(3);
    expect(withPlayedDay(day(), "2026-01-01").current).toBe(3);
    expect(withPlayedDay(day(), null).current).toBe(3);
  });
});

describe("refetchWait", () => {
  const resetsAt = "2026-01-03T00:00:00.000Z";
  it("waits until just after the day ends", () => {
    expect(refetchWait(resetsAt, Date.parse(resetsAt) - 5000)).toBe(6000);
  });
  it("keeps asking when the device clock is ahead of the server", () => {
    expect(refetchWait(resetsAt, Date.parse(resetsAt) + 1000)).toBe(60_000);
  });
  it("never waits longer than a day", () => {
    expect(refetchWait(resetsAt, Date.parse("2025-01-01T00:00:00Z"))).toBe(86_400_000);
  });
});

describe("matchStreak and resultStreakLine", () => {
  it("counts wins up to this match, ignoring unrated ones", () => {
    const found = matchStreak(page([match("c", "win"), match("x", "loss", { rated: false }), match("b", "win"), match("a", "loss")]), "c");
    expect(found).toEqual({ day: "2026-01-02", wins: 2, winsCapped: false });
    expect(resultStreakLine(found!, day())).toBe("Day streak: 4 days · 2 wins in a row");
  });
  it("marks a run that reaches past the page", () => {
    expect(matchStreak(page([match("b", "win"), match("a", "win")], 3), "b")).toMatchObject({ wins: 2, winsCapped: true });
  });
  it("says nothing for a missing or self-forfeited match", () => {
    expect(matchStreak(page([match("a", "win")]), "z")).toBeNull();
    expect(matchStreak(page([match("a", "loss", { forfeit: "self" })]), "a")).toBeNull();
  });
  it("drops the day part once the day has turned", () => {
    expect(resultStreakLine({ day: "2026-01-01", wins: 0, winsCapped: false }, day())).toBeNull();
  });
});
