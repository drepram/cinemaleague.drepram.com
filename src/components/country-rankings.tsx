import { useState } from "react";
import CountryFlag from "@/components/country-flag";

export type BoardEntry = { rank: number; id: string; country: string; rating: number; games: number; wins: number; draws: number; losses: number };

/** How far a country is from the next place, or how far ahead it is in first place. */
function Chase({ entries, index }: { entries: BoardEntry[]; index: number }) {
  const { rating } = entries[index];
  const first = index === 0;
  const rival = first ? entries[1] : entries[index - 1];
  if (!rival) return null;
  const points = first ? rating - rival.rating : rival.rating - rating + 1;
  // The bar runs from the place below to the place above.
  const floor = entries[index + 1]?.rating ?? rating - 16;
  const progress = Math.max(6, (rating - floor) / (rival.rating + 1 - floor) * 100);
  return (
    <span className="chase">
      {!first && <span className="chase-bar" style={{ "--fill": `${progress}%` } as React.CSSProperties} />}
      {points} {first ? "ahead of" : "to pass"} <CountryFlag country={rival.country} />
    </span>
  );
}

export default function CountryRankings({ entries, own, country, emptyMessage, rowLink }: { own?: BoardEntry | null; entries: BoardEntry[]; country: string; emptyMessage: string; rowLink: (country: string) => React.ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? entries : entries.slice(0, 10);
  // Your country stays in view with its real place when it is not among the rows shown.
  const below = shown.some((entry) => entry.country === country) ? null : entries.find((entry) => entry.country === country) ?? own ?? null;
  if (entries.length === 0) return <p className="leaderboard-empty">{emptyMessage}</p>;
  return (
    <>
    <div className="rankings">
      {shown.map((entry, index) => (
        <div className={`ranking ${index < 3 ? `podium podium-${index + 1}` : ""} ${entry.country === country ? "ranking-yours" : ""}`} key={entry.id}>
          <b>{index + 1}</b>
          <CountryFlag country={entry.country} className="leaderboard-country-flag" />
          <strong>{entry.country}</strong>
          {entry.country === country && <Chase entries={entries} index={index} />}
          <span className="ranking-rating">{entry.rating}</span>
          {index > 2 && <span className="ranking-games">{entry.games}</span>}
          {rowLink(entry.country)}
        </div>
      ))}
      {below && (
        <div className="ranking ranking-yours ranking-own">
          <b>{below.rank}</b>
          <CountryFlag country={below.country} className="leaderboard-country-flag" />
          <strong>{below.country}</strong>
          <span className="ranking-rating">{below.rating}</span>
          <span className="ranking-games">{below.games}</span>
          {rowLink(below.country)}
        </div>
      )}
      {entries.length > 3 && <div className="rankings-head"><span>Rating</span><span>Games</span></div>}
    </div>
    {entries.length > 10 && <button type="button" className="rankings-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "Show top 10" : `Show all ${entries.length} countries`}</button>}
    </>
  );
}
