import type { Metadata } from "next";
import LegalPage from "@/components/legal-page";
import { SOCIAL_CARD_IMAGE } from "@/lib/site-metadata";

export const metadata: Metadata = {
  title: "Terms of use",
  description: "Rules for Cinema League play, ranked matches, friend invites, country detection, and ratings.",
  alternates: { canonical: "/terms" },
  openGraph: {
    type: "article",
    title: "Terms of use | Cinema League",
    description: "Rules for Cinema League play, ranked matches, friend invites, country detection, and ratings.",
    images: [{ url: SOCIAL_CARD_IMAGE, width: 1200, height: 630, alt: "Cinema League — a worldwide country-vs-country film quiz" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Terms of use | Cinema League",
    description: "Rules for Cinema League play, ranked matches, friend invites, country detection, and ratings.",
    images: [SOCIAL_CARD_IMAGE],
  },
};

export default function TermsOfUsePage() {
  return <LegalPage
    title="Terms of use"
    introduction="These terms apply when you use Cinema League. By playing, you agree to use the service fairly and follow these rules."
    sections={[
      {
        heading: "Playing Cinema League",
        paragraphs: [
          "Cinema League is a five-question film quiz. You can play as a guest or optionally sign in with Google to use the same player profile across devices. Guest profiles use a random ID stored in the browser and do not provide cross-device recovery until linked to Google.",
          "The available modes are A Bit of Everything, Hidden Gems, Name That Film, Who Directed It?, Where's It From?, and When Was It Made? Hidden Gems uses catalogue audience-size data to select less familiar films. Match availability and opponents can vary; public matchmaking may pair you with a bot opponent.",
        ],
      },
      {
        heading: "Ranked matches and ratings",
        paragraphs: [
          "Every completed ranked public match updates both players’ ratings and, when the countries differ, both country ratings—including matches against bot opponents. Friend matches and bot-vs-bot scrimmages are unranked. Country and player leaderboards follow their published eligibility rules. Ratings are game results, not a statement about the worth of a player or country, and can change as matches are recorded or rules are updated.",
          "A ranked match that you leave is recorded as a forfeit. The losing player’s Elo penalty is doubled under the current rules. Joining a friend invite while you have an active match automatically forfeits that active match before the friend match begins.",
        ],
      },
      {
        heading: "Public statistics",
        paragraphs: [
          "Player and country statistics are public. By playing, you agree that your profile can be viewed under a generated handle, or a username you choose, by anyone, including anyone who has its link. A username must not impersonate anyone or be abusive; the service may change or remove one that does. This includes ranked statistics, match history with opponents, the countries in each match, the answers given, and matches played per day. Names, email addresses, and Google account data are not shown. The Privacy policy lists what appears on these pages.",
        ],
      },
      {
        heading: "Friend invites and rematches",
        bullets: [
          "Friend matches are unranked and do not change player or country ratings.",
          "An invite code or link is a bearer link: anyone who has it can attempt to join. Unmatched invites expire after 30 minutes. Share invite links only with the people you intend to invite.",
          "Opening a friend invite while you are in an active match ends that match as a forfeit before joining the friend match.",
          "A human rematch starts only after both players agree to the same category. A bot opponent accepts rematches automatically.",
        ],
      },
      {
        heading: "Fair play and acceptable use",
        bullets: [
          "Do not use scripts, automated clients, answer databases, outside help, or other tools to gain an unfair advantage in a match.",
          "Do not interfere with the service, attempt to bypass rate limits or matchmaking rules, or create requests that disrupt other players’ matches.",
          "Do not attempt to access another player’s match or invite without permission.",
          "We may rate-limit requests, decline matches, or restrict access where needed to protect the service and its players.",
        ],
      },
      {
        heading: "Country detection and rankings",
        paragraphs: [
          "Your country is automatically detected from the IP-based country code supplied by the hosting network and cannot be changed manually. A country assignment is used for gameplay and rating calculations only; it is not a statement about citizenship, identity, or political status.",
        ],
      },
      {
        heading: "Film data and third-party services",
        paragraphs: [
          "Film metadata and backdrops are provided by TMDB and remain subject to TMDB’s terms and rights. This product uses the TMDB API but is not endorsed or certified by TMDB. The website also relies on hosting, analytics, and sharing services described in the Privacy policy.",
        ],
      },
      {
        heading: "Availability and changes",
        paragraphs: [
          "The service, rankings, and match availability may change or be interrupted. Match results and ratings may be corrected if an error or abuse is found. We may update these terms as the service changes; continued use after an update means you accept the revised terms.",
        ],
      },
      {
        heading: "Account deletion requests",
        paragraphs: [
          "To request deletion of your Google-linked profile or guest profile and its associated player records, email contact@drepram.com or send a direct message to @drepram on X at https://x.com/drepram. Include the Google-linked email or enough information to identify a guest profile. Requests are handled manually. Never send your password.",
        ],
      },
      {
        heading: "Contact",
        paragraphs: [
          "Questions about these terms: contact@drepram.com or @drepram on X (https://x.com/drepram).",
        ],
      },
    ]}
  />;
}
