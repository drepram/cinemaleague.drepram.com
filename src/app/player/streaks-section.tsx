"use client";

import { FireIcon } from "@phosphor-icons/react";
import { ErrorState, LoadingState, Section } from "@/components/stats";
import { formatNumber, plural } from "@/lib/stats-format";
import type { PlayerStreaks } from "@/lib/stats-types";
import { nextMilestone } from "@/lib/streaks";
import { useStreaks } from "@/lib/use-streaks";

const dayFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const formatDay = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`));
/** The viewer's own clock time. */
const formatTime = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

function statusText({ current, best, playedToday, resetsAt }: PlayerStreaks["day"], isOwn: boolean) {
  const time = formatTime(resetsAt);
  if (playedToday) return isOwn ? `Done for today. The next day starts at ${time}.` : `Played today. The next day starts at ${time} your time.`;
  if (current > 0) return isOwn ? `Play a ranked match before ${time} to keep it.` : `Not played today yet. The streak ends at ${time} your time without a match.`;
  if (best > 0) return isOwn ? "Play a ranked match to start a new streak." : "No day streak running.";
  return isOwn ? "Play a ranked match to start your first streak." : "No day streak yet.";
}

function Days({ day }: { day: PlayerStreaks["day"] }) {
  const last = day.days.length - 1;
  return (
    <div>
      <ul className="st-days" aria-label="Last 14 days, oldest first">
        {day.days.map((item, index) => {
          const today = index === last;
          const played = item.matches > 0 || (today && day.playedToday);
          const detail = item.matches > 0 ? plural(item.matches, "ranked match", "ranked matches") : played ? "Played" : today ? "No ranked match yet" : "No ranked match";
          const label = today ? `Today, ${formatDay(item.day)}` : formatDay(item.day);
          return (
            <li key={item.day} className={played ? "st-day-played" : today ? "st-day-open" : undefined} data-tip={`${label}\n${detail}`}>
              <span className="visually-hidden">{`${label}: ${detail}`}</span>
            </li>
          );
        })}
      </ul>
      <p className="st-days-axis" aria-hidden="true"><span>{day.days[0] && formatDay(day.days[0].day)}</span><span>Today</span></p>
    </div>
  );
}

function Milestone({ current }: { current: number }) {
  const next = nextMilestone(current);
  if (next === null) return <p className="st-milestone-head"><strong>Every milestone reached</strong></p>;
  const left = plural(next - current, "day");
  const summary = `${current} of ${next} days, ${left} to go`;
  const size = `${(current / next) * 100}%`;
  return (
    <div>
      <p className="st-milestone-head"><span>Next milestone: <strong>{plural(next, "day")}</strong></span><span className="st-muted">{left} to go</span></p>
      <div className="st-track" role="img" aria-label={`Next milestone: ${summary}`} tabIndex={0} data-tip={`${left} to go to ${next} days`}>
        {current > 0 && <span className="st-bar" style={{ width: size }} data-tip={`${plural(current, "day")} so far\n${left} to go to ${next} days`} />}
        <span className="st-bar-rest" style={{ left: size }} data-tip={`${left} to go to ${next} days`} />
      </div>
    </div>
  );
}

function Run({ title, current, best, unit }: { title: string; current: number; best: number; unit: [string, string] }) {
  return (
    <div className="st-panel st-run">
      <h3 className="st-subhead">{title}</h3>
      <p className="st-run-value"><strong>{formatNumber(current)}</strong> {current === 1 ? unit[0] : unit[1]} now</p>
      <p className="st-muted">Best: <strong>{formatNumber(best)}</strong></p>
    </div>
  );
}

export default function StreaksSection({ playerId, isOwn }: { playerId: string; isOwn: boolean }) {
  const state = useStreaks(playerId);
  const { data } = state;
  return (
    <Section
      flat
      title="Streaks"
      description="Ranked matches only. Days are in UTC."
    >
      {!data ? (
        <div className="st-panel">
          {state.status === "loading" ? <LoadingState label="Loading streaks…" /> : <ErrorState message="Streaks could not be loaded." onRetry={state.retry} />}
        </div>
      ) : (
        <div className="st-streaks">
          <div className="st-panel st-streak-day">
            <h3 className="st-subhead">Daily play</h3>
            <div className={`st-flame${data.day.current > 0 ? "" : " st-flame-out"}`}>
              <FireIcon weight={data.day.playedToday ? "fill" : "regular"} aria-hidden="true" />
              <p className="st-flame-count"><strong>{formatNumber(data.day.current)}</strong> {data.day.current === 1 ? "day" : "days"}</p>
              <p className="st-muted">Best: <strong>{plural(data.day.best, "day")}</strong></p>
            </div>
            <p className="st-streak-status">{statusText(data.day, isOwn)}</p>
            <Days day={data.day} />
            <Milestone current={data.day.current} />
          </div>
          <Run title="Wins in a row" current={data.wins.current} best={data.wins.best} unit={["win", "wins"]} />
          <Run title="Right answers in a row" current={data.answers.current} best={data.answers.best} unit={["answer", "answers"]} />
        </div>
      )}
    </Section>
  );
}
