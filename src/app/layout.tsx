import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Script from "next/script";
import "flag-icons/css/flag-icons.min.css";
import PostHogInit from "@/components/posthog-init";
import { SOCIAL_CARD_IMAGE } from "@/lib/site-metadata";
import "./globals.css";
import "./legal.css";
import "./stats.css";

const dmSans = localFont({
  src: [
    { path: "../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-400-normal.woff2", weight: "400" },
    { path: "../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-500-normal.woff2", weight: "500" },
    { path: "../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-600-normal.woff2", weight: "600" },
    { path: "../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-700-normal.woff2", weight: "700" },
  ],
  variable: "--sans",
  display: "swap",
});
const youngSerif = localFont({
  src: "../../node_modules/@fontsource/young-serif/files/young-serif-latin-400-normal.woff2",
  variable: "--display",
  weight: "400",
  display: "swap",
});

const googleTagManagerId = "GTM-KP54QM4M";

export const metadata: Metadata = {
  metadataBase: new URL("https://cinemaleague.drepram.com"),
  title: { default: "Cinema League — Which country knows cinema best?", template: "%s | Cinema League" },
  description: "Five film questions. One rival. Every answer counts for your country. Play a live worldwide cinema duel and climb the rankings.",
  alternates: { canonical: "/" },
  icons: { icon: "/icon.svg?v=cinema-globe-20261223", apple: "/icon.svg?v=cinema-globe-20261223" },
  openGraph: {
    type: "website",
    siteName: "Cinema League",
    url: "https://cinemaleague.drepram.com/",
    title: "Cinema League — Which country knows cinema best?",
    description: "Five film questions against a rival. Every answer counts for your country.",
    images: [{ url: SOCIAL_CARD_IMAGE, width: 1200, height: 630, alt: "Cinema League — a worldwide country-vs-country film quiz" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Cinema League — Which country knows cinema best?",
    description: "Five film questions. One rival. Every answer counts for your country.",
    images: [{ url: SOCIAL_CARD_IMAGE, width: 1200, height: 630, alt: "Cinema League — a worldwide country-vs-country film quiz" }],
  },
};

export const viewport: Viewport = { themeColor: "#252d40" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${dmSans.variable} ${youngSerif.variable}`}>
        <noscript><iframe src={`https://www.googletagmanager.com/ns.html?id=${googleTagManagerId}`} height="0" width="0" style={{ display: "none", visibility: "hidden" }} title="Google Tag Manager" /></noscript>
        <Script id="google-tag-manager" strategy="afterInteractive">
          {`window.dataLayer = window.dataLayer || [];
function gtag(){window.dataLayer.push(arguments);}
gtag('js', new Date());
(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!=='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','${googleTagManagerId}');`}
        </Script>
        <PostHogInit />
        {children}
      </body>
    </html>
  );
}
