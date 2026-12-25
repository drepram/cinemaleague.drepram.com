"use client";

import { useState } from "react";
import { Against, ApiView, BarList, EmptyState, MatchRounds, RecordBar, Section, StatTile, TileGrid } from "@/components/stats";
import { useApi } from "@/lib/api";
import {
  accuracyItems, formatDate, formatDuration, formatNumber, formatPercent, formatSigned, isProvisional, modeLabel,
  NO_VALUE, plural, ratio, SAMPLE, scoreRate, type BarItem,
} from "@/lib/stats-format";
import type { Accuracy, Highlight, MatchDetail, PlayerStats } from "@/lib/stats-types";

/** Games before a player appears in the rankings (MIN_LEADERBOARD_GAMES in the API). */
const RANKED_GAMES = 5;
/** Matches before "versus expectation" means anything. */
const EXPECTATION_MATCHES = 20;

const needed = (have: number, want: number, unit: string) => `${formatNumber(have)} of ${formatNumber(want)} ${unit} needed`;

/** A tile that shows what is still needed while the sample is small. */
function RateTile({ label, value, have, want, unit, sub, hint }: { label: string; value: string; have: number; want: number; unit: string; sub?: string; hint?: string }) {
  const low = have < want;
  return <StatTile label={label} value={low ? NO_VALUE : value} lowSample={low} sub={low ? needed(have, want, unit) : sub} hint={hint} />;
}

export function SummarySection({ data }: { data: PlayerStats }) {
  const { record, streaks, history } = data;
  const { mode, range } = data.filters;
  const summary = mode === "all" ? undefined : data.modes.find((item) => item.mode === mode);
  const current = streaks.current;
  const streakWord = current && { win: ["win", "wins"], draw: ["draw", "draws"], loss: ["loss", "losses"] }[current.result];
  const forfeits = [
    record.forfeitsGiven ? `${plural(record.forfeitsGiven, "match", "matches")} forfeited` : null,
    record.forfeitsReceived ? `${plural(record.forfeitsReceived, "opponent forfeit")} received` : null,
  ].filter(Boolean).join(" · ");

  return (
    <Section
      title={mode === "all" ? "All modes" : modeLabel(mode)}
      description={mode === "all" ? "Ranked matches. Pick a mode for Elo and rank." : "Ranked matches. A forfeit counts as a loss."}
    >
      {summary && history && (
        <TileGrid>
          <StatTile
            label="Current Elo"
            value={formatNumber(summary.rating)}
            sub={isProvisional(summary.games) ? `Provisional: ${formatNumber(summary.games)} of ${SAMPLE.provisionalElo} games` : `After ${plural(summary.games, "game")}`}
          />
          <StatTile
            label={range === "all" ? "Peak Elo" : "Peak in range"}
            value={formatNumber(history.peak?.rating)}
            sub={history.peak ? formatDate(history.peak.at) : undefined}
          />
          {summary.rank !== null
            ? <StatTile label="Rank" value={formatNumber(summary.rank)} sub={`of ${plural(summary.rankedCount, "ranked player")}`} />
            : <StatTile
                label="Rank"
                value={NO_VALUE}
                lowSample
                sub={!data.player.signedIn ? "Sign in to get ranked" : summary.games < RANKED_GAMES ? `${formatNumber(summary.games)} of ${RANKED_GAMES} games to get ranked` : "Not ranked"}
              />}
        </TileGrid>
      )}
      <RecordBar wins={record.wins} draws={record.draws} losses={record.losses} label="Ranked record" />
      <TileGrid>
        <RateTile label="Score rate" value={formatPercent(scoreRate(record))} have={record.matches} want={SAMPLE.rate} unit="matches" hint="Wins, plus half of draws" />
        <StatTile
          label="Current streak"
          value={current && streakWord ? `${formatNumber(current.length)} ${streakWord[current.length === 1 ? 0 : 1]}` : NO_VALUE}
          tone={current?.result === "win" ? "win" : current?.result === "loss" ? "loss" : "default"}
        />
        <StatTile label="Best win streak" value={formatNumber(streaks.bestWin)} />
        <StatTile label="Best unbeaten run" value={formatNumber(streaks.bestUnbeaten)} />
      </TileGrid>
      {forfeits && <p className="st-muted st-note">{forfeits}</p>}
    </Section>
  );
}

function withSpeed(rows: Accuracy[]): BarItem[] {
  return accuracyItems(rows).map((item, index) => {
    const row = rows[index];
    return {
      ...item,
      rightNote: row.correct >= SAMPLE.medianSpeed && row.avgCorrectMs !== null ? `Right answers took ${formatDuration(row.avgCorrectMs)} on average` : undefined,
      missedNote: row.timeouts ? `Including ${plural(row.timeouts, "timeout")}` : undefined,
    };
  });
}

export function AccuracySection({ data }: { data: PlayerStats }) {
  const { totals } = data;
  return (
    <Section title="Accuracy and speed" description={`A timeout is a miss. Percentages need ${SAMPLE.accuracy} answers.`}>
      <TileGrid>
        <RateTile label="Right answers" value={formatPercent(ratio(totals.correct, totals.rounds))} have={totals.rounds} want={SAMPLE.accuracy} unit="answers" sub={`${formatNumber(totals.correct)} of ${formatNumber(totals.rounds)}`} />
        <RateTile label="Median time" value={formatDuration(totals.medianCorrectMs)} have={totals.correct} want={SAMPLE.medianSpeed} unit="right answers" hint="Half of the right answers were faster than this" />
        <StatTile label="Fastest right answer" value={formatDuration(totals.fastestCorrectMs)} />
        <StatTile label="Timeouts" value={formatNumber(totals.timeouts)} sub={`in ${plural(totals.rounds, "question")}`} />
        <StatTile label="Points scored" value={formatNumber(totals.pointsFor)} sub={`${formatNumber(totals.pointsAgainst)} by opponents`} />
      </TileGrid>
      <div className="st-columns">
        <div>
          <h3 className="st-subhead">By question type</h3>
          <BarList items={withSpeed(data.byQuestionType)} />
        </div>
        <div>
          <h3 className="st-subhead">By round</h3>
          <BarList items={withSpeed(data.byRound)} />
        </div>
      </div>
    </Section>
  );
}

export function FilmSection({ data }: { data: PlayerStats }) {
  return (
    <Section title="Film knowledge" description={`By film decade and country. Percentages need ${SAMPLE.accuracy} answers.`}>
      <div className="st-columns">
        <div>
          <h3 className="st-subhead">By decade</h3>
          <BarList items={accuracyItems(data.byDecade)} />
        </div>
        <div>
          <h3 className="st-subhead">By film country (most asked)</h3>
          <BarList items={accuracyItems(data.byFilmCountry)} showFlags />
        </div>
      </div>
    </Section>
  );
}

const HIGHLIGHTS: Record<Highlight["kind"], { label: string; value: (value: number) => string; action: string }> = {
  "best-win": { label: "Highest-rated opponent beaten", value: (value) => `${formatNumber(value)} Elo`, action: "Show rounds" },
  "biggest-margin": { label: "Biggest winning margin", value: (value) => `${formatNumber(value)} points`, action: "Show rounds" },
  "fastest-answer": { label: "Fastest right answer", value: (value) => formatDuration(value), action: "Show rounds" },
  "perfect-matches": { label: "Matches with all 5 right", value: (value) => formatNumber(value), action: "Show latest one" },
  "biggest-gain": { label: "Biggest rating gain", value: (value) => `${formatSigned(value)} Elo`, action: "Show rounds" },
};

function Rounds({ path }: { path: string }) {
  const state = useApi<MatchDetail>(path);
  return <ApiView state={state} loadingLabel="Loading rounds…">{(detail) => <MatchRounds detail={detail} />}</ApiView>;
}

export function HighlightsSection({ data }: { data: PlayerStats }) {
  const [open, setOpen] = useState<Highlight["kind"] | null>(null);
  return (
    <Section flat title="Highlights" description="Best ranked moments.">
      {data.highlights.length === 0 ? <EmptyState title="No highlights yet">Win a ranked match or answer a question right to set the first one.</EmptyState> : (
        <ul className="st-highlights">
          {data.highlights.map((item) => {
            const info = HIGHLIGHTS[item.kind];
            const expanded = open === item.kind;
            return (
              <li key={item.kind}>
                <div className="st-highlight">
                  <div>
                    <p className="st-muted">{info.label}</p>
                    <p className="st-highlight-value">{info.value(item.value)}</p>
                    {item.at && <p className="st-muted st-note">{item.opponent && <><Against opponent={item.opponent} /> · </>}{formatDate(item.at)}</p>}
                  </div>
                  {item.matchId && (
                    <button type="button" className="link-button" aria-expanded={expanded} aria-label={`${expanded ? "Hide rounds" : info.action}: ${info.label}`} onClick={() => setOpen(expanded ? null : item.kind)}>
                      {expanded ? "Hide rounds" : info.action}
                    </button>
                  )}
                </div>
                {expanded && item.matchId && <Rounds path={`/v1/players/${data.player.id}/matches/${item.matchId}`} />}
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

export function ExpectationSection({ data, who }: { data: PlayerStats; who: string }) {
  const { matches, actual, expected } = data.versusExpected;
  const difference = actual - expected;
  return (
    <Section title="Versus Elo expectation" description="Results against what ratings predicted. A draw counts half.">
      {matches < EXPECTATION_MATCHES ? (
        <p className="st-muted">This needs {EXPECTATION_MATCHES} ranked matches in the selected view. So far {who} {who === "you" ? "have" : "has"} {formatNumber(matches)}.</p>
      ) : (
        <TileGrid>
          <StatTile label="Actual score" value={formatNumber(actual)} sub={`from ${plural(matches, "match", "matches")}`} />
          <StatTile label="Expected score" value={formatNumber(Number(expected.toFixed(1)))} sub="from the ratings" />
          <StatTile
            label="Difference"
            value={formatSigned(difference, 1)}
            tone={difference >= 0.05 ? "win" : difference <= -0.05 ? "loss" : "default"}
            sub={difference >= 0.05 ? "Better than expected" : difference <= -0.05 ? "Below expectation" : "As expected"}
          />
        </TileGrid>
      )}
    </Section>
  );
}

export function ComebackSection({ data }: { data: PlayerStats }) {
  const { comebacks } = data;
  return (
    <Section title="Comebacks" description="Trailing after two rounds, and how it ended.">
      {comebacks.matches === 0 ? <p className="st-muted">No such matches in this view.</p> : (
        <>
          <RecordBar wins={comebacks.wins} draws={comebacks.draws} losses={comebacks.losses} label="Results from behind" />
          <p className="st-muted st-note">
            {comebacks.matches < SAMPLE.rate
              ? `A comeback rate appears after ${SAMPLE.rate} such matches.`
              : `Won ${formatPercent(ratio(comebacks.wins, comebacks.matches))} of them.`}
          </p>
        </>
      )}
    </Section>
  );
}
