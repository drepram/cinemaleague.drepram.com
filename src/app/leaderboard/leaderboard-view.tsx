"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import InfoTip from "@/components/info-tip";
import ModeKeys from "@/components/mode-keys";
import Pager from "@/components/pager";
import PlayerRankings from "@/components/player-rankings";
import { useApi, withQuery } from "@/lib/api";
import { countryName } from "@/lib/countries";
import { modes } from "@/lib/game";
import { formatNumber, plural } from "@/lib/stats-format";
import type { PlayerBoard } from "@/lib/stats-types";
import { useSession } from "@/lib/use-session";

const SEARCH_DELAY_MS = 300;

export default function LeaderboardView() {
  const params = useSearchParams();
  const mode = modes.find((item) => item.id === params.get("mode")) ?? modes[0];
  const country = countryName(params.get("country")) ? params.get("country")!.toUpperCase() : "";
  const query = (params.get("q") ?? "").slice(0, 40);
  const page = Math.min(400, Math.max(1, Math.floor(Number(params.get("page"))) || 1));
  const { session, status } = useSession(false);
  const youId = session?.identity === "google" ? session.playerId : null;
  const state = useApi<PlayerBoard>(status === "loading" ? null : withQuery("/v1/leaderboard/players", { mode: mode.id, country, q: query, page: page > 1 ? page : null, player: youId }));
  const board = state.data;

  // Every filter lives in the address, so a view can be shared and survives Back.
  const show = (next: { mode?: string; country?: string; q?: string; page?: number }) => {
    const filters = { mode: mode.id, country, q: query, page, ...next };
    // Anything but turning the page starts again from the first one.
    if (next.page === undefined) filters.page = 1;
    window.history.replaceState(null, "", withQuery("/leaderboard", { mode: filters.mode, country: filters.country.toLowerCase(), q: filters.q, page: filters.page > 1 ? filters.page : null }));
  };

  const [draft, setDraft] = useState(query);
  useEffect(() => {
    if (draft.trim() === query) return;
    const timer = window.setTimeout(() => show({ q: draft.trim() }), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  });

  const pageCount = board ? Math.max(1, Math.ceil(board.total / board.pageSize)) : 1;
  const turn = (next: number) => {
    show({ page: next });
    document.getElementById("top-players")?.scrollIntoView({ block: "start" });
  };
  const youListed = board?.entries.some((entry) => entry.player.id === youId);
  const where = country ? countryName(country) : null;
  const filtered = Boolean(country || query);

  return (
    <>
      <ModeKeys selected={mode.id} onSelect={(next) => show({ mode: next })} />

      <form className="board-filters" role="search" onSubmit={(event) => { event.preventDefault(); show({ q: draft.trim() }); }}>
        <input type="search" aria-label="Search players by name" placeholder="Search players" autoComplete="off" spellCheck={false} maxLength={40} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <select aria-label="Country" value={country} onChange={(event) => show({ country: event.target.value })}>
          <option value="">All countries</option>
          {country && board && !board.countries.some((item) => item.code === country) && <option value={country}>{where}</option>}
          {board?.countries.map((item) => <option key={item.code} value={item.code!}>{item.name} ({item.players})</option>)}
        </select>
      </form>

      <section className="page-section" id="top-players" aria-busy={state.status === "loading"}>
        <div className="info-row">
          <InfoTip label="About Top players" heading={<h2>Top players</h2>}>{`${board?.minGames ?? 5} games to qualify. Ranked by Elo.`}</InfoTip>
        </div>
        <p className="page-note" role="status">
          {mode.name}{where ? ` · ${where}` : ""}
          {board ? ` · ${query ? `${plural(board.total, "match", "matches")} for “${query}”` : plural(board.players, "player")}` : ""}
          {filtered && <> · <button type="button" className="link-button" onClick={() => { setDraft(""); show({ country: "", q: "" }); }}>Clear filters</button></>}
        </p>
        {state.status === "error" ? (
          <p className="leaderboard-empty">The leaderboard is unavailable right now. <button type="button" className="link-button" onClick={state.retry}>Try again</button></p>
        ) : !board ? (
          <p className="leaderboard-empty">Loading players…</p>
        ) : board.entries.length === 0 ? (
          <p className="leaderboard-empty">
            {board.total > 0 ? <>There is no page {board.page}. <button type="button" className="link-button" onClick={() => show({ page: 1 })}>Go to the first page</button></>
              : query ? `No ranked player’s name contains “${query}”.`
                : `No one${where ? ` from ${where}` : ""} has played ${board.minGames} games here yet. The top spot is open.`}
          </p>
        ) : (
          <div className={state.status === "loading" ? "board-stale" : undefined}>
            <PlayerRankings entries={board.entries} youId={youId} mode={mode.id} podium={!query} />
          </div>
        )}
        {board?.you && !youListed && (
          <Link className="own-country-link" href={`/player?mode=${mode.id}`} prefetch={false}>
            <span>You are number {formatNumber(board.you.rank)}{where ? ` in ${where}` : ""} with {formatNumber(board.you.rating)} Elo</span>
          </Link>
        )}
        {board && <Pager page={page} count={pageCount} onTurn={turn} label="Leaderboard pages" />}
      </section>

      {status === "ready" && !youId && (
        <section className="page-section">
          <h2>Want your name here?</h2>
          <p className="page-note">Sign in and play five games in a category.</p>
          <Link className="button button-dark page-button" href="/account">Sign in</Link>
        </section>
      )}
    </>
  );
}
