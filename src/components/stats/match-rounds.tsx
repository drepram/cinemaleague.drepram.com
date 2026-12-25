import Image from "next/image";
import ModeIcon from "@/components/mode-icon";
import { modeLabel } from "@/lib/stats-format";
import type { MatchDetail, RoundDetail } from "@/lib/stats-types";

function Pick({ who, pick, options }: { who: string; pick: RoundDetail["player"]; options: string[] }) {
  return (
    <p className={pick.correct ? "st-pick st-pick-right" : "st-pick st-pick-wrong"}>
      <span className="st-pick-who">{who}</span>
      <span>{pick.optionIndex < 0 ? "Timed out" : options[pick.optionIndex] ?? "Unavailable"}</span>
      <span className="st-pick-result">{pick.correct ? `✓ ${pick.points} pts` : pick.optionIndex < 0 ? "✗" : "✗ Incorrect"}</span>
    </p>
  );
}

/** Round-by-round answers of one match. Names default to the handles in the match. */
export function MatchRounds({ detail, playerName = detail.match.player.handle, opponentName = detail.match.opponent.handle }: { detail: MatchDetail; playerName?: string; opponentName?: string }) {
  if (!detail.rounds.length) return <p className="st-muted">No rounds were played.</p>;
  return (
    <ol className="st-rounds">
      {detail.rounds.map((round) => (
        <li key={round.index}>
          {round.backdropPath && <Image className="st-still" src={`https://image.tmdb.org/t/p/w300${round.backdropPath}`} alt="" width={300} height={169} unoptimized />}
          <div>
            <p className="st-round-title">Round {round.index + 1} · <ModeIcon mode={round.mode} /> {modeLabel(round.mode)}</p>
            <p className="st-muted">{round.filmTitle} ({round.filmYear}) · Answer: {round.options[round.answerIndex] ?? "Unavailable"}</p>
            <Pick who={playerName} pick={round.player} options={round.options} />
            <Pick who={opponentName} pick={round.opponent} options={round.options} />
          </div>
        </li>
      ))}
    </ol>
  );
}
