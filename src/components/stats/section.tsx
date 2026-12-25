import { useId } from "react";
import InfoTip from "@/components/info-tip";

export function Section({ title, description, actions, id, flat = false, children }: { title: string; description?: string; actions?: React.ReactNode; id?: string; flat?: boolean; children: React.ReactNode }) {
  const headingId = useId();
  return (
    <section className="st-section" id={id} aria-labelledby={headingId} tabIndex={id ? -1 : undefined}>
      <div className="st-section-head">
        <div className="info-row">
          {description ? <InfoTip label={`About ${title}`} heading={<h2 id={headingId}>{title}</h2>}>{description}</InfoTip> : <h2 id={headingId}>{title}</h2>}
        </div>
        {actions}
      </div>
      <div className={flat ? "st-rows" : "st-panel"}>{children}</div>
    </section>
  );
}

export function TileGrid({ children }: { children: React.ReactNode }) {
  return <dl className="st-tiles">{children}</dl>;
}

/** Place inside TileGrid. */
export function StatTile({ label, value, sub, hint, tone = "default", lowSample = false }: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  /** Explains the figure, in a tooltip. */
  hint?: string;
  tone?: "default" | "win" | "loss";
  /** Greys the value. Pass "–" as value and say what is needed in `sub`. */
  lowSample?: boolean;
}) {
  return (
    <div className={`st-tile st-tone-${tone}${lowSample ? " st-low" : ""}`} data-tip={hint} tabIndex={hint ? 0 : undefined}>
      <dt>{label}</dt>
      <dd className="st-tile-value">{value}</dd>
      {sub && <dd className="st-tile-sub">{sub}</dd>}
      {hint && <dd className="visually-hidden">{hint}</dd>}
    </div>
  );
}
