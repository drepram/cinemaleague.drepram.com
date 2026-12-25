// Contract between api/src/stats.mjs and the stats pages.
//
// All routes are public, read-only GETs. Query parameters:
//   mode  = "all" (default) | a game mode
//   range = "7d" | "30d" | "90d" | "all" (default)
// Unknown values are 400, unknown player or country is 404.
//
//   GET /v1/players/:playerId/stats?mode&range            -> PlayerStats
//   GET /v1/players/:playerId/matches?mode&range&opponent&q&result&type&forfeit&sort&limit&page -> MatchPage
//   GET /v1/players/:playerId/matches/:matchId            -> MatchDetail
//   GET /v1/players/:playerId/streaks                     -> PlayerStreaks
//   GET /v1/countries/:code/stats?mode&range              -> CountryStats
//   GET /v1/countries/:code/matches?mode&range&opponent&limit&page   -> MatchPage
//
// Rules
// - Only completed matches. A forfeit is a loss for whoever forfeited, whatever the score.
// - Player and country records, charts and breakdowns use rated matches only. Unrated (friend)
//   matches appear only in the player's match list. Country figures also require two different countries.
// - A match's countries are the snapshot stored on the match, not the player's current country.
// - Timestamps are ISO 8601 strings. Country codes are ISO 3166-1 alpha-2, upper case.
// - Nothing private is ever returned: no email, Google name or avatar, device hash, or last-seen time.

import type { GameMode } from "@/lib/game";

export type StatsMode = GameMode | "all";
export type StatsRange = "7d" | "30d" | "90d" | "all";
export type MatchResult = "win" | "draw" | "loss";
export type CountryRef = { code: string; name: string };
/** A stable, non-identifying public name derived from the player id. */
export type PlayerRef = { id: string; handle: string; country: CountryRef };
export type Record3 = { matches: number; wins: number; draws: number; losses: number };

/** One card per game mode. Current values; not affected by the range filter. */
export type ModeSummary = {
  mode: GameMode;
  rating: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  /** Rating points gained or lost over the last 30 days. */
  change30d: number;
  /** null when not ranked (players: fewer than 5 games; countries: no games). */
  rank: number | null;
  rankedCount: number;
};

export type RatingPoint = {
  at: string;
  rating: number;
  delta: number;
  matchId: string;
  opponent: Opponent;
  result: MatchResult;
};

export type RatingHistory = {
  /** The category plotted. */
  mode: GameMode;
  /** Rating before the first point. */
  start: number;
  /** Oldest first, at most 500 (downsampled keeping each day's last value). */
  points: RatingPoint[];
  peak: { rating: number; at: string } | null;
  low: { rating: number; at: string } | null;
};

export type HeadToHead = Record3 & {
  opponent: CountryRef;
  pointsFor: number;
  pointsAgainst: number;
  correctFor: number;
  correctAgainst: number;
  /** Net rating change from matches against this country. */
  netRating: number;
  lastPlayedAt: string;
  /** Country pages only: distinct players of this country involved. */
  distinctPlayers?: number;
};

export type Streaks = { current: { result: MatchResult; length: number } | null; bestWin: number; bestUnbeaten: number };

/** answered counts resolved rounds presented, including timeouts. */
export type Accuracy = { key: string; label: string; answered: number; correct: number; timeouts: number; avgCorrectMs: number | null };

export type ScoreTotals = {
  pointsFor: number;
  pointsAgainst: number;
  correct: number;
  rounds: number;
  timeouts: number;
  avgCorrectMs: number | null;
  medianCorrectMs: number | null;
  fastestCorrectMs: number | null;
};

export type MatchSummary = {
  id: string;
  completedAt: string;
  mode: GameMode;
  rated: boolean;
  result: MatchResult;
  /** "self" means the subject (player or country of the page) forfeited. */
  forfeit: "self" | "opponent" | null;
  player: PlayerRef;
  opponent: PlayerRef;
  score: { player: number; opponent: number };
  correct: { player: number; opponent: number };
  /** Player rating change on player routes, country rating change on country routes. null if none. */
  ratingDelta: number | null;
};

/** `total` counts every match the filters allow, across all pages. */
export type MatchPage = { matches: MatchSummary[]; total: number; page: number; pageSize: number };

export type RoundDetail = {
  index: number;
  mode: GameMode;
  prompt: string;
  filmTitle: string;
  filmYear: number;
  backdropPath: string | null;
  options: string[];
  answerIndex: number;
  player: { optionIndex: number; correct: boolean; points: number };
  opponent: { optionIndex: number; correct: boolean; points: number };
};

export type MatchDetail = { match: MatchSummary; rounds: RoundDetail[] };

/** A named opponent. A guest is described by country instead of by handle. */
export type Opponent = PlayerRef & { guest: boolean };

/** Rank at the end of each UTC day since first ranked, oldest first. */
export type RankHistory = { mode: GameMode; points: { at: string; rank: number; of: number }[] };

export type Highlight = {
  kind: "best-win" | "biggest-margin" | "fastest-answer" | "perfect-matches" | "biggest-gain";
  value: number;
  matchId: string | null;
  opponent: Opponent | null;
  at: string | null;
};

export type PlayerStats = {
  player: PlayerRef & { joinedAt: string; signedIn: boolean };
  filters: { mode: StatsMode; range: StatsRange };
  modes: ModeSummary[];
  record: Record3 & { forfeitsGiven: number; forfeitsReceived: number; unratedMatches: number };
  totals: ScoreTotals;
  streaks: Streaks;
  /** null when mode=all: no category is picked for the reader. */
  history: RatingHistory | null;
  /** One per category played in range when mode=all, otherwise empty. */
  histories: RatingHistory[];
  headToHead: HeadToHead[];
  /** key: question type ("mainstream" | "arthouse" | "world" | "cinephile") */
  byQuestionType: Accuracy[];
  /** key: "1970" etc. */
  byDecade: Accuracy[];
  /** key: film production country name; top 8 by sample */
  byFilmCountry: Accuracy[];
  /** key: "1".."5" */
  byRound: Accuracy[];
  /** Matches that reached round 3 with the player behind, and how they ended. */
  comebacks: Record3;
  /** Actual minus Elo-expected score over rated matches with known pre-match ratings. */
  versusExpected: { matches: number; actual: number; expected: number };
  highlights: Highlight[];
  rankHistory: RankHistory[];
  /** Matches per UTC day, last 365 days, only days with matches. Ignores the range filter. */
  activity: { date: string; matches: number }[];
};

export type RankedPlayer = Record3 & { rank: number; player: PlayerRef; rating: number };
/** Net country rating points earned by a player's matches. */
export type Contributor = { player: PlayerRef; matches: number; wins: number; netRating: number };

export type CountryStats = {
  country: CountryRef;
  filters: { mode: StatsMode; range: StatsRange };
  modes: ModeSummary[];
  record: Record3 & { pointsFor: number; pointsAgainst: number; activePlayers: number };
  totals: ScoreTotals;
  streaks: Streaks;
  /** Last 10 results, newest first. */
  form: MatchResult[];
  /** null when mode=all: no category is picked for the reader. */
  history: RatingHistory | null;
  /** One per category played in range when mode=all, otherwise empty. */
  histories: RatingHistory[];
  headToHead: HeadToHead[];
  /** Current country, humans, 5+ games. A chosen category lists `players`; mode=all lists each category's leader. */
  topPlayers: { mode: StatsMode; players: RankedPlayer[]; leaders: (RankedPlayer & { mode: GameMode })[] };
  contributors: Contributor[];
  rankHistory: RankHistory[];
  byQuestionType: (Accuracy & { globalAnswered: number; globalCorrect: number })[];
};

/** GET /v1/leaderboard/players: signed-in players only. */
export type PlayerBoard = {
  mode: string;
  minGames: number;
  /** Ranked players under the country filter, and how many of them match the search. */
  players: number;
  total: number;
  page: number;
  pageSize: number;
  entries: RankedPlayer[];
  you: RankedPlayer | null;
  /** Countries that have ranked players in this mode. */
  countries: (CountryRef & { players: number })[];
};

/** GET /v1/players/:playerId/streaks. Ranked matches only, all time, all categories. */
export type PlayerStreaks = {
  day: {
    current: number;
    best: number;
    playedToday: boolean;
    /** The last 14 UTC days, oldest first. */
    days: { day: string; matches: number }[];
    /** When the current UTC day ends. */
    resetsAt: string;
  };
  wins: { current: number; best: number };
  answers: { current: number; best: number };
};
