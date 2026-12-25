import CountryFlag from "@/components/country-flag";
import { playerHref } from "@/lib/api";
import { formatNumber } from "@/lib/stats-format";
import type { RankedPlayer } from "@/lib/stats-types";

/** The country rankings' podium and list, for players. Each place links to the player's stats. */
export default function PlayerRankings({ entries, youId, mode, podium = true }: { entries: RankedPlayer[]; youId?: string | null; mode: string; podium?: boolean }) {
  // The column names sit under the podium, or above the list when there is none.
  const raised = (rank: number) => podium && rank <= 3;
  const hasPodium = entries.some((entry) => raised(entry.rank));
  const hasList = entries.some((entry) => !raised(entry.rank));
  return (
    <ol className={`rankings player-rankings ${hasPodium ? "" : "rankings-flat"}`}>
      {entries.map((entry) => (
        <li className={`ranking ${raised(entry.rank) ? `podium podium-${entry.rank}` : ""} ${entry.player.id === youId ? "ranking-yours" : ""}`} key={entry.player.id}>
          <b>{entry.rank}</b>
          <CountryFlag country={entry.player.country.name} className="leaderboard-country-flag" />
          <strong>{entry.player.handle}</strong>
          <span className="ranking-rating">{formatNumber(entry.rating)}</span>
          {!raised(entry.rank) && <span className="ranking-games">{formatNumber(entry.matches)}</span>}
          <a className="row-link" href={playerHref(entry.player.id, { mode })} aria-label={`${entry.player.handle} stats`} />
        </li>
      ))}
      {hasList && <li className="rankings-head" aria-hidden="true"><span>Rating</span><span>Games</span></li>}
    </ol>
  );
}
