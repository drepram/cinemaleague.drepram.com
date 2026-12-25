import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadingState, StatsShell } from "@/components/stats";
import PlayerView from "./player-view";
import "./player.css";

export const metadata: Metadata = {
  title: "Player stats",
  description: "Elo history, match record, head-to-head by country and film knowledge of a Cinema League player.",
  alternates: { canonical: "/player" },
};

export default function PlayerPage() {
  return (
    <Suspense fallback={<StatsShell><h1 className="st-sr">Player stats</h1><LoadingState label="Loading stats…" /></StatsShell>}>
      <PlayerView />
    </Suspense>
  );
}
