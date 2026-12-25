import { describe, expect, it } from "vitest";
import { withQuery } from "@/lib/api";
import { countryCode, countryName, flagCode } from "@/lib/countries";
import { accuracyItems, formatDate, formatDuration, formatNumber, formatPercent, formatRate, formatSigned, heatLevel, heatmapWeeks, isProvisional, linearScale, modeLabel, nearestIndex, niceTicks, parseMode, parseRange, SAMPLE, scoreRate, sortHeadToHead } from "@/lib/stats-format";
import type { HeadToHead } from "@/lib/stats-types";

describe("number and date formatting", () => {
  it("formats numbers, signs and percentages", () => {
    expect(formatNumber(12840)).toBe("12,840");
    expect(formatNumber(null)).toBe("–");
    expect(formatSigned(12)).toBe("+12");
    expect(formatSigned(-5)).toBe("−5");
    expect(formatSigned(-0.01, 1)).toBe("0.0");
    expect(formatPercent(0.6667)).toBe("67%");
    expect(formatPercent(null)).toBe("–");
  });

  it("formats durations and UTC dates", () => {
    expect(formatDuration(840)).toBe("0.8s");
    expect(formatDuration(65_000)).toBe("1m 05s");
    expect(formatDuration(null)).toBe("–");
    expect(formatDate("2026-12-03T23:30:00.000Z")).toBe("3 Dec 2026");
    expect(formatDate("nonsense")).toBe("–");
  });
});

describe("samples and rates", () => {
  it("counts a draw as half a win", () => {
    expect(scoreRate({ matches: 10, wins: 5, draws: 2 })).toBe(0.6);
    expect(scoreRate({ matches: 0, wins: 0, draws: 0 })).toBeNull();
  });

  it("hides rates under the threshold", () => {
    expect(formatRate(0.5, SAMPLE.rate - 1, SAMPLE.rate)).toBe("–");
    expect(formatRate(0.5, SAMPLE.rate, SAMPLE.rate)).toBe("50%");
    expect(isProvisional(19)).toBe(true);
    expect(isProvisional(20)).toBe(false);
  });

  it("turns accuracy rows into bars with a global tick", () => {
    const [item] = accuracyItems([{ key: "world", label: "World", answered: 40, correct: 10, timeouts: 0, avgCorrectMs: null, globalAnswered: 100, globalCorrect: 50 }]);
    expect(item).toMatchObject({ value: 0.25, n: 40, hits: 10, compare: 0.5 });
  });

  it("keeps small samples last when sorting by rate", () => {
    const row = (code: string, matches: number, wins: number): HeadToHead => ({ opponent: { code, name: code }, matches, wins, draws: 0, losses: matches - wins, pointsFor: 0, pointsAgainst: 0, correctFor: 0, correctAgainst: 0, netRating: 0, lastPlayedAt: "2026-12-01T00:00:00Z" });
    const rows = [row("AA", 2, 2), row("BB", 10, 4), row("CC", 6, 5)];
    expect(sortHeadToHead(rows, "rate", "desc").map((item) => item.opponent.code)).toEqual(["CC", "BB", "AA"]);
    expect(sortHeadToHead(rows, "rate", "asc").map((item) => item.opponent.code)).toEqual(["BB", "CC", "AA"]);
    expect(sortHeadToHead(rows, "matches", "desc").map((item) => item.opponent.code)).toEqual(["BB", "CC", "AA"]);
  });
});

describe("chart helpers", () => {
  it("builds round ticks around the data", () => {
    const ticks = niceTicks(988, 1063);
    expect(ticks[0]).toBeLessThanOrEqual(988);
    expect(ticks.at(-1)).toBeGreaterThanOrEqual(1063);
    expect(niceTicks(1000, 1000).length).toBeGreaterThan(1);
  });

  it("scales and finds the nearest point", () => {
    expect(linearScale([0, 10], [0, 100])(5)).toBe(50);
    expect(linearScale([3, 3], [0, 100])(3)).toBe(50);
    expect(nearestIndex(74, 0, 100, 5)).toBe(3);
    expect(nearestIndex(-20, 0, 100, 5)).toBe(0);
  });

  it("lays activity out in Monday-first UTC weeks", () => {
    const weeks = heatmapWeeks([{ date: "2026-12-21", matches: 3 }], 2, new Date("2026-12-23T12:00:00Z"));
    expect(weeks[0][0]?.date).toBe("2026-12-14");
    expect(weeks[1][0]).toEqual({ date: "2026-12-21", matches: 3 });
    expect(weeks[1][3]).toBeNull();
    expect(heatLevel(0, 10)).toBe(0);
    expect(heatLevel(1, 1)).toBe(1);
    expect(heatLevel(10, 10)).toBe(4);
  });
});

describe("countries, modes and queries", () => {
  it("maps codes, names and historical aliases", () => {
    expect(countryName("id")).toBe("Indonesia");
    expect(countryCode("West Germany")).toBe("DE");
    expect(flagCode("Hong Kong SAR China")).toBe("hk");
    expect(flagCode("JP")).toBe("jp");
    expect(flagCode("Atlantis")).toBe("un");
  });

  it("parses filters and omits defaults", () => {
    expect(parseMode("world")).toBe("world");
    expect(parseMode("x")).toBe("all");
    expect(parseRange("1y")).toBe("all");
    expect(modeLabel("deep-cuts")).toBe("Hidden Gems");
    expect(withQuery("/v1/x", { mode: "all", range: "7d", opponent: null })).toBe("/v1/x?range=7d");
  });
});
