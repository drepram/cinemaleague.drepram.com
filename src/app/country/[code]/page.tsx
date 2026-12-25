import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LoadingState, StatsShell } from "@/components/stats";
import { countryCodes, countryHref, countryName } from "@/lib/countries";
import CountryHeader from "./country-header";
import { SOCIAL_CARD_IMAGE } from "@/lib/site-metadata";
import CountryView from "./country-view";
import "./country.css";

export const dynamicParams = false;

export function generateStaticParams() {
  return countryCodes.map((code) => ({ code: code.toLowerCase() }));
}

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  const name = countryName(code);
  if (!name) return {};
  const title = `${name} film quiz stats`;
  const description = `${name} in Cinema League: Elo rating, head-to-head records, rivalries, top players and recent ranked matches against other countries.`;
  return {
    title,
    description,
    alternates: { canonical: countryHref(code) },
    openGraph: { type: "website", siteName: "Cinema League", url: countryHref(code), title: `${title} | Cinema League`, description, images: [SOCIAL_CARD_IMAGE] },
    twitter: { card: "summary_large_image", title: `${title} | Cinema League`, description, images: [SOCIAL_CARD_IMAGE] },
  };
}

export default async function CountryPage({ params }: Props) {
  const { code } = await params;
  const name = countryName(code);
  if (!name) notFound();
  const upper = code.toUpperCase();
  return (
    <StatsShell>
      {/* useSearchParams needs a boundary in a static export; the fallback is what gets prerendered. */}
      <Suspense fallback={<><CountryHeader code={upper} name={name} /><LoadingState label="Loading country stats…" /></>}>
        <CountryView key={upper} code={upper} name={name} />
      </Suspense>
    </StatsShell>
  );
}
