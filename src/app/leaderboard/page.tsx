import type { Metadata } from "next";
import { Suspense } from "react";
import { siteLinks } from "@/lib/site-links";
import SiteShell from "@/components/site-shell";
import LeaderboardView from "./leaderboard-view";

export const metadata: Metadata = {
  title: "Player leaderboard",
  description: "The highest-rated Cinema League players in every category.",
  alternates: { canonical: "/leaderboard" },
};

export default function LeaderboardPage() {
  return (
    <SiteShell navLinks={[{ href: "/", label: "Play" }, ...siteLinks]}>
      <h1 className="page-title">Leaderboard</h1>
      <Suspense fallback={<p className="leaderboard-empty">Loading players…</p>}>
        <LeaderboardView />
      </Suspense>
    </SiteShell>
  );
}
