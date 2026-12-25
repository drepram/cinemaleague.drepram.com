"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ApiView, BarList, EmptyState, FilterBar, FormStrip, HeadToHeadTable, MatchList, ModeCards, RatingChart, RatingLines, RankChart, RecordBar,
  Section, StatTile, TileGrid,
} from "@/components/stats";
import { trackAnalytics } from "@/lib/analytics";
import { useApi, withQuery } from "@/lib/api";
import { accuracyItems, formatNumber, formatPercent, isProvisional, modeLabel, NO_VALUE, parseMode, parseRange, plural, RESULT_LABEL, SAMPLE, scoreRate } from "@/lib/stats-format";
import type { CountryStats, StatsMode, StatsRange } from "@/lib/stats-types";
import CountryHeader from "./country-header";
import { Contributors, ModeStrength, RivalryCards, rivalries, TopPlayers } from "./insights";

/** "All modes, in the last 30 days", following the data on screen. */

function streakText(streaks: CountryStats["streaks"]) {
  const current = streaks.current;
  if (!current) return NO_VALUE;
  const word = RESULT_LABEL[current.result].toLowerCase();
  return `${current.length} ${current.length === 1 ? word : current.result === "loss" ? "losses" : `${word}s`}`;
}

function Summary({ data }: { data: CountryStats }) {
  const { record, streaks, history } = data;
  const elo = history ? data.modes.find((item) => item.mode === history.mode) : undefined;
  const lowRate = record.matches < SAMPLE.rate;
  const ranked = elo && elo.games > 0;
  return (
    <Section title="Summary" description={data.history ? "Elo and rank are current." : "Pick a category for Elo and rank."}>
      <div className="st-country-tiles"><TileGrid>
        {history && (
          <>
            <StatTile label="Elo rating" value={ranked ? formatNumber(elo.rating) : NO_VALUE} sub={ranked ? `${modeLabel(history.mode)}${isProvisional(elo.games) ? ` · Provisional, under ${SAMPLE.provisionalElo} games` : ""}` : "No games yet"} />
            <StatTile label="Country rank" value={elo?.rank ? `#${formatNumber(elo.rank)}` : NO_VALUE} sub={elo?.rank ? `of ${plural(elo.rankedCount, "country", "countries")} in ${modeLabel(history.mode)}` : "Not ranked yet"} />
          </>
        )}
        <StatTile label="Score rate" value={lowRate ? NO_VALUE : formatPercent(scoreRate(record))} sub={lowRate ? `Needs ${SAMPLE.rate} matches` : undefined} hint="Wins, plus half of draws" lowSample={lowRate} />
        <StatTile label="Points for" value={formatNumber(record.pointsFor)} sub={`${formatNumber(record.pointsAgainst)} against`} />
        <StatTile label="Active players" value={formatNumber(record.activePlayers)} />
        <StatTile label="Current streak" value={streakText(streaks)} />
        <StatTile label="Best win streak" value={formatNumber(streaks.bestWin)} sub={`Best unbeaten run: ${formatNumber(streaks.bestUnbeaten)}`} />
      </TileGrid></div>
      <RecordBar wins={record.wins} draws={record.draws} losses={record.losses} />
      <FormStrip results={data.form} />
    </Section>
  );
}

function Stats({ data, code, name, mode, range, onFilter }: { data: CountryStats; code: string; name: string; mode: StatsMode; range: StatsRange; onFilter: (mode: StatsMode, range: StatsRange) => void }) {
  const [opponent, setOpponent] = useState<string | null>(null);
  const select = (next: string | null) => {
    setOpponent(next);
    if (!next) return;
    const section = document.getElementById("recent-matches");
    section?.scrollIntoView({ block: "start" });
    section?.focus({ preventScroll: true });
  };
  const neverPlayed = data.modes.every((item) => item.games === 0) && data.record.matches === 0;

  if (neverPlayed) {
    return (
      <Section title="The first match is yours">
        <EmptyState title={`${name} has not played another country yet`}>
          <p>Play a ranked match against someone abroad and put {name} on the table.</p>
          <p><Link className="button button-dark" href="/">Play a match</Link></p>
        </EmptyState>
      </Section>
    );
  }

  const cards = rivalries(data.headToHead);
  const matches = data.record.matches;
  return (
    <>
      <FilterBar range={range} onRangeChange={(next) => onFilter(mode, next)} />
      <Section flat title="Ratings by mode" description="Current ratings. Tap a mode to focus on it.">
        <ModeCards modes={data.modes} selected={mode} onSelect={(next) => onFilter(next, range)} />
      </Section>

      {matches === 0 ? (
        <Section title="No matches with these filters">
          <EmptyState title={`${name} has no international matches here`}>
            <p>Widen the filters, or play one and start the record.</p>
            <p className="st-country-actions">
              <button type="button" className="button" onClick={() => onFilter("all", "all")}>All modes, all time</button>
              <Link className="button" href="/">Play a match</Link>
            </p>
          </EmptyState>
        </Section>
      ) : (
        <>
          <Summary data={data} />

          <Section flat title="Top players" description={data.topPlayers.mode === "all" ? "The best player in each category." : "Current ratings. 5 games to qualify."}>
            <TopPlayers board={data.topPlayers} />
          </Section>

          <Section flat title="Top contributors" description={`Rating each player won or lost for ${name}. Signed in players with 5 or more games in a category.`}>
            <Contributors key={`${data.filters.mode}-${data.filters.range}`} rows={data.contributors} />
          </Section>

          <Section title="Elo history" description={data.filters.mode === "all" ? "One line per mode." : "Rating after each international match."}>
            {data.history ? <RatingChart history={data.history} /> : <RatingLines histories={data.histories} />}
          </Section>

          <Section title="Rank history" description="Rank among countries at the end of each day in UTC.">
            <RankChart histories={data.rankHistory} empty="Ranks start with the first ranked match." />
          </Section>

          <Section flat title="Head-to-head by country" description={`Net is rating won or lost. Score rate needs ${SAMPLE.headToHead} matches.`}>
            <HeadToHeadTable rows={data.headToHead} selected={opponent} onSelect={select} />
          </Section>

          {cards.length > 0 && (
            <Section flat title="Rivalries" description={`Countries faced ${SAMPLE.headToHead} or more times.`}>
              <RivalryCards cards={cards} selected={opponent} onSelect={select} />
            </Section>
          )}

          <Section title="Accuracy by question type" description={`Right answers against the global average. Needs ${SAMPLE.accuracy} answers.`}>
            <BarList items={accuracyItems(data.byQuestionType)} emptyTitle="No answers yet" />
          </Section>
        </>
      )}

      <Section title="Strength across modes" description="Longer bar, more countries beaten.">
        <ModeStrength modes={data.modes} />
      </Section>

      {matches > 0 && (
        <Section flat id="recent-matches" title="Recent international matches" description={`Rating changes are for ${name}.`}>
          <MatchList
            endpoint={`/v1/countries/${code}/matches`}
            mode={mode}
            range={range}
            opponent={opponent}
            onOpponentChange={setOpponent}
            opponents={data.headToHead.map((row) => row.opponent)}
            showPlayer
            detailPath={(match) => `/v1/players/${encodeURIComponent(match.player.id)}/matches/${encodeURIComponent(match.id)}`}
          />
        </Section>
      )}
    </>
  );
}

export default function CountryView({ code, name }: { code: string; name: string }) {
  const search = useSearchParams();
  const mode = parseMode(search.get("mode"));
  const range = parseRange(search.get("range"));
  const state = useApi<CountryStats>(withQuery(`/v1/countries/${code}/stats`, { mode, range }));

  useEffect(() => {
    trackAnalytics("country_stats_viewed");
  }, [code]);

  // replaceState keeps useSearchParams in step without a navigation or a new history entry.
  const onFilter = (nextMode: StatsMode, nextRange: StatsRange) => {
    window.history.replaceState(null, "", withQuery(window.location.pathname, { mode: nextMode, range: nextRange }));
  };

  return (
    <>
      <CountryHeader code={code} name={name} />
      <ApiView state={state} loadingLabel="Loading country stats…" notFound={<EmptyState title="No stats for this country"><Link className="button" href="/#table">Country rankings</Link></EmptyState>}>
        {(data) => (
          <div className="st-country">
            <Stats data={data} code={code} name={name} mode={mode} range={range} onFilter={onFilter} />
          </div>
        )}
      </ApiView>
    </>
  );
}
