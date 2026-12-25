import type { Metadata } from "next";
import LegalPage from "@/components/legal-page";
import { SOCIAL_CARD_IMAGE } from "@/lib/site-metadata";

export const metadata: Metadata = {
  title: "Privacy policy",
  description: "How Cinema League uses guest and Google-linked profiles, match data, public statistics, browser storage, and analytics.",
  alternates: { canonical: "/privacy" },
  openGraph: {
    type: "article",
    title: "Privacy policy | Cinema League",
    description: "How Cinema League uses guest and Google-linked profiles, match data, public statistics, browser storage, and analytics.",
    images: [{ url: SOCIAL_CARD_IMAGE, width: 1200, height: 630, alt: "Cinema League — a worldwide country-vs-country film quiz" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Privacy policy | Cinema League",
    description: "How Cinema League uses guest and Google-linked profiles, match data, public statistics, browser storage, and analytics.",
    images: [SOCIAL_CARD_IMAGE],
  },
};

export default function PrivacyPolicyPage() {
  return <LegalPage
    title="Privacy policy"
    introduction="Cinema League is a film-quiz game you can play as a guest or with an optional Google-linked profile. This policy explains what information the service uses to run matches, keep ratings, and provide cross-device sign-in."
    sections={[
      {
        heading: "Guest profiles and Google sign-in",
        paragraphs: [
          "You can play as a guest. A guest profile is identified by a random device ID stored in this browser’s local storage. Without Google sign-in, another browser or device creates a separate guest profile.",
          "If you choose Google sign-in, Cinema League receives a verified Google account identifier, email address, display name, and profile image, and links that identity to your player profile. You can then sign in on another device to use the same ratings and match history. Google sign-in uses a secure, HTTP-only session cookie; Cinema League does not receive or store your Google password.",
          "Signing out ends the current Google session but does not delete ratings or match history. Clearing local storage removes this browser’s guest device ID but does not delete records already held by the service.",
        ],
      },
      {
        heading: "Information used for gameplay",
        bullets: [
          "A one-way hash of the device ID, the country you play for, and player rating/statistics for each game mode. If you use Google sign-in, the service also stores your Google account identifier, verified email, display name, profile image, and a hash of the session token.",
          "Match mode, country snapshots, timestamps, scores, answer option indexes, whether each answer was correct, points, round deadlines, match results, and forfeits. Answers are stored as quiz selections; the game does not ask you to type a free-form answer.",
          "Friend invite codes and their match status. An unmatched invite expires after 30 minutes. Matchmaking queue entries are temporary and expire after about two minutes.",
          "Cinema League detects a country from the IP-based country code supplied by the hosting network and uses it for matches and country ratings. VPNs, mobile networks, or inaccurate IP data can affect the detected country; manual changes are not available.",
        ],
      },
      {
        heading: "How we use this information",
        paragraphs: [
          "We use the device identifier to recognize the same guest browser, return its ratings, pair players, authorize match snapshots, and apply rate limits. We use answers and match records to calculate scores, settle player and country ratings, show results, enforce the ranked-match rules, and prevent duplicate or overlapping matches.",
          "Ranked matches affect ratings. Friend matches and bot-vs-bot scrimmages are unranked. A player leaderboard entry appears after five rated games in that mode. Country ratings appear after a ranked match between different countries. There is no limit on how often ranked matches between the same pair of players count.",
        ],
      },
      {
        heading: "Public profiles and statistics",
        paragraphs: [
          "Every player profile, including guest and Google-linked profiles, has a public statistics page under a handle that the service generates, or under a username that a signed-in player chooses. Anyone can view it without signing in. Signed-in players with 5 or more games in a category also appear on the public player leaderboard and in their country’s top players, with their name, country, rating, and results. Country pages and other players’ match histories link to player pages, and anyone who has a page’s link can open it.",
          "Names, email addresses, Google account identifiers, profile images, device IDs or their hashes, and last-seen times are not shown on these pages. A generated handle stays the same for a profile. A chosen username replaces it everywhere, including on past matches, and can be changed once every 30 days. Someone who knows which name is yours can see the information listed below.",
        ],
        bullets: [
          "The handle or username, the country currently assigned to the profile, and the date the profile was created.",
          "Ratings, rating history, ranks, wins, draws, losses, streaks, accuracy and answer-time statistics, and other figures calculated from ranked matches.",
          "Completed match history, including opponents’ handles, the country each side played for, date and time, game mode, scores, forfeits, and rating changes. Unranked friend matches also appear in the match history.",
          "The questions in each of those matches, the answers both players selected, whether they were correct or timed out, and the points earned.",
          "The number of ranked matches played on each day over the past year.",
        ],
      },
      {
        heading: "Browser storage and server logs",
        paragraphs: [
          "The browser stores the guest device ID and your sound and music settings in local storage. When you open a statistics page from the home screen, the selected game mode is kept in session storage so it can be restored when you return. The country is detected from the connection and is not saved as a browser preference. Signed-in profiles use a secure, HTTP-only cookie; the session token itself is not stored in local storage.",
          "When PostHog is configured, Cinema League sends limited product events such as app opens, selected game mode, match starts/completions, answer submissions by round number, invite actions, and sharing. These events do not include the guest device ID, match ID, invite code, selected answer text, or country, and player profile identifiers in page addresses are removed before events are sent. PostHog uses a pseudonymous browser identifier to distinguish visitors and associate events from the same browser. Analytics respects the browser’s Do Not Track setting; automatic click capture and session recordings are disabled.",
          "The API receives the device ID in a request header and stores its hash rather than the raw ID in the player database. The server and hosting infrastructure may process connection IP addresses and request metadata for rate limiting, security, reliability, and operational logs. These values are not shown on public statistics pages.",
        ],
      },
      {
        heading: "Service providers and third parties",
        bullets: [
          "Cloudflare Pages serves the website. The game API and its PostgreSQL/Redis services run on a separate server.",
          "Google processes the sign-in request and returns the verified profile information you choose to share. Google handles that information under its own privacy terms.",
          "Google Tag Manager is loaded by the site. Tags configured in that container may collect page or event data, including page addresses (the address of a player page contains that profile’s identifier), and may use their own cookies or identifiers. The providers used by those tags handle data under their own privacy terms.",
          "PostHog provides product analytics when configured for the deployment. Its analytics service receives the event data described above and may store a pseudonymous browser identifier. PostHog’s handling of that data is subject to its privacy terms.",
          "TMDB provides film metadata and images. Some film backdrop images are requested by your browser from TMDB’s image service, which receives the usual request information such as your IP address. Cinema League is not endorsed or certified by TMDB.",
          "If you choose Share or Share to X, the result text and site link are passed to the system share target or X, as selected by you.",
        ],
      },
      {
        heading: "Retention and requests",
        paragraphs: [
          "Player ratings, country ratings, completed match records, and answer records are stored in the service database. There is no automatic deletion schedule or in-app account deletion control at this time. Temporary invite codes, matchmaking entries, and cached film data expire separately as described above.",
          "To request deletion of your profile and associated player records, email contact@drepram.com or send a direct message to @drepram on X at https://x.com/drepram. Include the Google-linked email for a signed-in profile, or enough information to locate a guest profile (for example, the link to its statistics page, or its country, game mode, and approximate match date). Requests are handled manually. Do not send passwords or other sensitive information; Cinema League does not ask for them.",
        ],
      },
      {
        heading: "Changes to this policy",
        paragraphs: [
          "We may update this policy when the service or its data practices change. The updated date at the top of this page indicates the latest revision.",
        ],
      },
    ]}
  />;
}
