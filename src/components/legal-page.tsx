import BrandMark from "@/components/brand-mark";
import Link from "next/link";

export type LegalSection = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
};

export default function LegalPage({
  title,
  introduction,
  sections,
}: {
  title: string;
  introduction: string;
  sections: LegalSection[];
}) {
  return (
    <main className="legal-page-shell">
      <header className="legal-page-header">
        <Link className="legal-brand" href="/" aria-label="Cinema League home">
          <BrandMark />
          <span>Cinema League</span>
        </Link>
        <Link className="legal-home-link" href="/">Home</Link>
      </header>
      <article className="legal-document">
        <p className="legal-eyebrow">Cinema League · Legal</p>
        <h1>{title}</h1>
        <p className="legal-introduction">{introduction}</p>
        <p className="legal-updated">Last updated: December 23, 2026</p>
        {sections.map((section) => (
          <section className="legal-section" key={section.heading}>
            <h2>{section.heading}</h2>
            {section.paragraphs?.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
            {section.bullets && <ul>{section.bullets.map((bullet, index) => <li key={index}>{bullet}</li>)}</ul>}
          </section>
        ))}
      </article>
      <footer className="legal-page-footer">
        <Link href="/privacy">Privacy policy</Link>
        <Link href="/terms">Terms of use</Link>
        <a href="mailto:contact@drepram.com">Contact</a>
        <a href="https://x.com/drepram" target="_blank" rel="noreferrer">X · @drepram ↗</a>
      </footer>
    </main>
  );
}
