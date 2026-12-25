import { formatNumber, plural, RESULT_LABEL, RESULT_LETTER } from "@/lib/stats-format";
import type { MatchResult } from "@/lib/stats-types";

export function RecordBar({ wins, draws, losses, label = "Record" }: { wins: number; draws: number; losses: number; label?: string }) {
  const total = wins + draws + losses;
  const parts = [
    { result: "win" as const, count: wins, name: wins === 1 ? "win" : "wins" },
    { result: "draw" as const, count: draws, name: draws === 1 ? "draw" : "draws" },
    { result: "loss" as const, count: losses, name: losses === 1 ? "loss" : "losses" },
  ];
  return (
    <div className="st-record" role="group" aria-label={`${label}: ${parts.map((part) => `${part.count} ${part.name}`).join(", ")}`}>
      <div className="st-record-bar" aria-hidden="true">
        {parts.map((part) => part.count > 0 && <span key={part.result} className={`st-fill-${part.result}`} style={{ flexGrow: part.count }} data-tip={`${formatNumber(part.count)} ${part.name}\n${Math.round((part.count / total) * 100)}% of ${plural(total, "match", "matches")}`} />)}
      </div>
      <ul className="st-record-legend">
        {parts.map((part) => <li key={part.result}><i className={`st-fill-${part.result}`} aria-hidden="true" /><strong>{formatNumber(part.count)}</strong> {part.name}</li>)}
        <li className="st-muted">{plural(total, "match", "matches")}</li>
      </ul>
    </div>
  );
}

/** `results` newest first, as the API sends them. Drawn oldest to newest, left to right. */
export function FormStrip({ results, max = 10, label = "Recent form" }: { results: MatchResult[]; max?: number; label?: string }) {
  const shown = results.slice(0, max).reverse();
  if (!shown.length) return <p className="st-muted">No recent matches.</p>;
  return (
    <div className="st-form">
      <ol aria-label={`${label}, oldest first`}>
        {shown.map((result, index) => (
          <li key={index} className={`st-result st-result-${result}`} data-tip={`${RESULT_LABEL[result]}\nNewest is on the right`}>
            <span aria-hidden="true">{RESULT_LETTER[result]}</span>
            <span className="st-sr">{RESULT_LABEL[result]}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
