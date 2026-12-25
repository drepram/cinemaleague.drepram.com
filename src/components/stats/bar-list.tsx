import { formatNumber, formatPercent, formatSigned, plural, SAMPLE, type BarItem } from "@/lib/stats-format";
import { CountryFlag } from "./links";
import { EmptyState } from "./states";

/**
 * Horizontal bars.
 * accuracy: value and compare are 0..1. Rows with n < minSample are listed compactly as counts instead of
 * getting a bar; rows under SAMPLE.solidAccuracy get a paler one.
 * signed: bars grow left (negative) or right (positive) of zero.
 */
export function BarList({ items, variant = "accuracy", minSample = variant === "accuracy" ? SAMPLE.accuracy : 0, compareLabel = "Global", unit = variant === "accuracy" ? "answer" : "match", showFlags = false, emptyTitle = "Nothing to show yet" }: {
  items: BarItem[];
  variant?: "accuracy" | "signed";
  minSample?: number;
  compareLabel?: string;
  /** What n counts, singular: "answer", "match". */
  unit?: "answer" | "match";
  /** Draw a flag from each label (film production countries). */
  showFlags?: boolean;
  emptyTitle?: string;
}) {
  if (!items.length) return <EmptyState title={emptyTitle} />;
  const count = (n: number) => plural(n, unit, unit === "match" ? "matches" : "answers");
  const scale = variant === "signed" ? Math.max(1, ...items.map((item) => Math.abs(item.value ?? 0))) : 1;
  const rated = items.filter((item) => item.value !== null && item.n >= minSample);
  const unrated = items.filter((item) => !rated.includes(item));
  const isSmall = (item: BarItem) => variant === "accuracy" && item.n < SAMPLE.solidAccuracy;
  const hasCompare = variant === "accuracy" && rated.some((item) => typeof item.compare === "number");
  const flag = (item: BarItem) => showFlags && <CountryFlag country={item.label} decorative />;
  return (
    <div className="st-bars">
      {hasCompare && (
        <p className="st-bars-key">
          <span><i className="st-key-tick" aria-hidden="true" />{compareLabel} average</span>
        </p>
      )}
      {rated.length > 0 && (
        <ul>
          {rated.map((item) => {
            const value = item.value ?? 0;
            const size = Math.min(1, Math.abs(value) / scale) * 100;
            const compare = variant === "accuracy" && typeof item.compare === "number" ? item.compare : null;
            // What the filled and the empty part of the bar stand for, each with its own details.
            const right = item.hits ?? Math.round(value * item.n);
            const average = compare !== null ? `${compareLabel} average: ${formatPercent(compare)}` : null;
            const rough = isSmall(item) ? `Fewer than ${SAMPLE.solidAccuracy} ${unit === "match" ? "matches" : "answers"}: a rough guide` : null;
            const tip = (...lines: (string | null | undefined)[]) => [item.label, ...lines, rough].filter(Boolean).join("\n");
            const filled = variant === "accuracy"
              ? tip(`${formatNumber(right)} right of ${count(item.n)} (${formatPercent(value)})`, item.rightNote, average)
              : tip(`${formatSigned(value)} over ${count(item.n)}`, item.rightNote);
            const empty = variant === "accuracy"
              ? tip(`${formatNumber(item.n - right)} missed (${formatPercent(1 - value)})`, item.missedNote, average)
              : filled;
            const summary = [item.label, `${variant === "accuracy" ? formatPercent(value) : formatSigned(value)} of ${count(item.n)}`, item.rightNote, item.missedNote, average, rough].filter(Boolean).join(". ");
            return (
              <li key={item.key} className={isSmall(item) ? "st-small" : undefined}>
                <div className="st-bar-head">
                  <span className="st-bar-label">{flag(item)}{item.label}</span>
                  <span className="st-bar-value"><strong>{variant === "accuracy" ? formatPercent(value) : formatSigned(value)}</strong> · {count(item.n)}</span>
                </div>
                <div className={`st-track st-track-${variant}`} role="img" aria-label={summary} tabIndex={0} data-tip={empty}>
                  {variant === "accuracy" && <span className="st-bar" style={{ width: `${size}%` }} data-tip={filled} />}
                  {variant === "accuracy" && <span className="st-bar-rest" style={{ left: `${size}%` }} data-tip={empty} />}
                  {variant === "signed" && value !== 0 && <span className={`st-bar st-bar-${value > 0 ? "up" : "down"}`} style={{ width: `${size / 2}%` }} data-tip={filled} />}
                  {compare !== null && <span className="st-tick" style={{ left: `${compare * 100}%` }} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {unrated.length > 0 && (
        <div className="st-unrated">
          <p>{rated.length ? "Too few to rate" : "No percentages yet"} (under {count(minSample)}), {variant === "accuracy" ? "right answers so far" : "counts so far"}:</p>
          <ul>
            {unrated.map((item) => (
              <li key={item.key}>{flag(item)}<span>{item.label}</span> <strong>{item.hits !== undefined ? `${formatNumber(item.hits)} of ${formatNumber(item.n)}` : count(item.n)}</strong></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
