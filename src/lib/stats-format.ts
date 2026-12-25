import { modes, type GameMode } from "@/lib/game";
import type { Accuracy, HeadToHead, MatchResult, Record3, StatsMode, StatsRange } from "@/lib/stats-types";

/** Smallest samples before a figure is shown as a rate. */
export const SAMPLE = {
  /** Matches before a win rate or score rate. */
  rate: 10,
  /** Matches before a head-to-head percentage. */
  headToHead: 5,
  /** Answered rounds before an accuracy. */
  accuracy: 10,
  /** Answered rounds before an accuracy stops being drawn as a small sample. */
  solidAccuracy: 30,
  /** Correct answers before a median speed. */
  medianSpeed: 10,
  /** Games below which an Elo rating is provisional. */
  provisionalElo: 20,
} as const;

export const NO_VALUE = "–";
const MINUS = "−";

export const RANGE_OPTIONS: { id: StatsRange; label: string }[] = [
  { id: "7d", label: "7 days" },
  { id: "30d", label: "30 days" },
  { id: "90d", label: "90 days" },
  { id: "all", label: "All time" },
];

/** Reads after "matches" or a mode name. */
export const RANGE_PHRASE: Record<StatsRange, string> = {
  "7d": "in the last 7 days",
  "30d": "in the last 30 days",
  "90d": "in the last 90 days",
  all: "all time",
};

export function parseMode(value: string | null | undefined): StatsMode {
  return modes.some((item) => item.id === value) ? (value as GameMode) : "all";
}

export function parseRange(value: string | null | undefined): StatsRange {
  return RANGE_OPTIONS.some((item) => item.id === value) ? (value as StatsRange) : "all";
}

export function modeLabel(mode: StatsMode) {
  return modes.find((item) => item.id === mode)?.name ?? "All modes";
}

export const RESULT_LABEL: Record<MatchResult, string> = { win: "Win", draw: "Draw", loss: "Loss" };
export const RESULT_LETTER: Record<MatchResult, string> = { win: "W", draw: "D", loss: "L" };

const numberFormat = new Intl.NumberFormat("en-US");

export function formatNumber(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return NO_VALUE;
  return numberFormat.format(value).replace("-", MINUS);
}

/** "+12", "−5", "0". `digits` fixes the decimals. */
export function formatSigned(value: number | null | undefined, digits = 0) {
  if (value === null || value === undefined || !Number.isFinite(value)) return NO_VALUE;
  const rounded = Number(value.toFixed(digits));
  const text = Math.abs(rounded).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return rounded > 0 ? `+${text}` : rounded < 0 ? `${MINUS}${text}` : text;
}

/** ratio is 0..1. */
export function formatPercent(ratio: number | null | undefined, digits = 0) {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return NO_VALUE;
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function ratio(part: number, whole: number): number | null {
  return whole > 0 ? part / whole : null;
}

/** (wins + half the draws) / matches, or null with no matches. */
export function scoreRate(record: Pick<Record3, "matches" | "wins" | "draws">): number | null {
  return ratio(record.wins + record.draws * 0.5, record.matches);
}

/** A percentage, or "–" when the sample is below `minSample`. */
export function formatRate(value: number | null, sample: number, minSample: number) {
  return sample < minSample ? NO_VALUE : formatPercent(value);
}

export function isProvisional(games: number) {
  return games < SAMPLE.provisionalElo;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const shortDateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });

function format(formatter: Intl.DateTimeFormat, iso: string | null | undefined) {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? formatter.format(date) : NO_VALUE;
}

/** "3 Dec 2026" (UTC). */
export const formatDate = (iso: string | null | undefined) => format(dateFormat, iso);
/** "3 Dec" (UTC). */
export const formatShortDate = (iso: string | null | undefined) => format(shortDateFormat, iso);
export const formatMonth = (iso: string) => format(monthFormat, iso);

/** Answer or play time: "0.8s", "12.3s", "1m 05s". */
export function formatDuration(ms: number | null | undefined) {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return NO_VALUE;
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`;
}

export function plural(count: number, one: string, many = `${one}s`) {
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
}

// Head to head

export type HeadToHeadSort = "country" | "matches" | "rate" | "points" | "net" | "last";
export type SortDirection = "asc" | "desc";

/** Rows under the percentage threshold stay last when sorting by rate. */
export function sortHeadToHead(rows: HeadToHead[], sort: HeadToHeadSort, direction: SortDirection) {
  const sign = direction === "asc" ? 1 : -1;
  const value = (row: HeadToHead) => {
    if (sort === "matches") return row.matches;
    if (sort === "rate") return scoreRate(row) ?? 0;
    if (sort === "points") return row.pointsFor - row.pointsAgainst;
    if (sort === "net") return row.netRating;
    if (sort === "last") return Date.parse(row.lastPlayedAt);
    return 0;
  };
  return [...rows].sort((a, b) => {
    if (sort === "rate") {
      const low = Number(a.matches < SAMPLE.headToHead) - Number(b.matches < SAMPLE.headToHead);
      if (low) return low;
    }
    if (sort === "country") return sign * a.opponent.name.localeCompare(b.opponent.name);
    return sign * (value(a) - value(b)) || b.matches - a.matches || a.opponent.name.localeCompare(b.opponent.name);
  });
}

// Accuracy

export type BarItem = {
  key: string;
  label: string;
  /** accuracy lists: 0..1. signed lists: any number. */
  value: number | null;
  /** Sample behind the value, printed next to it. */
  n: number;
  /** Numerator, so low samples can read "4 of 12". */
  hits?: number;
  /** Comparison tick, same unit as value. */
  compare?: number | null;
  /** Extra tooltip line for the filled part of the bar, and for the rest. */
  rightNote?: string;
  missedNote?: string;
};

/** Accuracy rows from the API as BarList items. Global figures become the comparison tick. */
export function accuracyItems(rows: (Accuracy & { globalAnswered?: number; globalCorrect?: number })[]): BarItem[] {
  return rows.map((row) => ({
    key: row.key,
    label: row.label,
    value: ratio(row.correct, row.answered),
    n: row.answered,
    hits: row.correct,
    compare: row.globalAnswered ? ratio(row.globalCorrect ?? 0, row.globalAnswered) : null,
  }));
}

// Chart scales

export function linearScale(domain: [number, number], range: [number, number]) {
  const span = domain[1] - domain[0];
  return (value: number) => span === 0 ? (range[0] + range[1]) / 2 : range[0] + (value - domain[0]) / span * (range[1] - range[0]);
}

/** Round ticks that enclose min..max. The first and last tick are the axis domain. */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) { min -= 10; max += 10; }
  const rough = (max - min) / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((item) => item * power >= rough) ?? 10) * power;
  const first = Math.floor(min / step) * step;
  const last = Math.ceil(max / step) * step;
  return Array.from({ length: Math.round((last - first) / step) + 1 }, (_, index) => Number((first + index * step).toFixed(6)));
}

/** Index of the evenly spaced point nearest to x. */
export function nearestIndex(x: number, start: number, end: number, count: number) {
  if (count <= 1 || end <= start) return 0;
  return Math.max(0, Math.min(count - 1, Math.round((x - start) / (end - start) * (count - 1))));
}

export type HeatDay = { date: string; matches: number };

const DAY_MS = 86_400_000;

/** Weeks (Monday first, UTC) ending with the week of `today`. Days after today are null. */
export function heatmapWeeks(activity: HeatDay[], weeks: number, today: Date): (HeatDay | null)[][] {
  const counts = new Map(activity.map((day) => [day.date, day.matches]));
  const end = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const monday = end - ((new Date(end).getUTCDay() + 6) % 7) * DAY_MS;
  const first = monday - (weeks - 1) * 7 * DAY_MS;
  return Array.from({ length: weeks }, (_, week) => Array.from({ length: 7 }, (_, day) => {
    const time = first + (week * 7 + day) * DAY_MS;
    if (time > end) return null;
    const date = new Date(time).toISOString().slice(0, 10);
    return { date, matches: counts.get(date) ?? 0 };
  }));
}

/** 0 (none) to 4, relative to the busiest day. */
export function heatLevel(matches: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (matches <= 0 || max <= 0) return 0;
  return Math.max(1, Math.min(4, Math.ceil(matches / Math.max(4, max) * 4))) as 1 | 2 | 3 | 4;
}
