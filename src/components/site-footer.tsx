import Link from "next/link";
import { ArrowUpRightIcon, XLogoIcon } from "@phosphor-icons/react";
import BrandMark from "@/components/brand-mark";

export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="footer-brand"><BrandMark /><span>Cinema League</span></div>
      <p>Film data and backdrops via TMDB; Cinema League is not endorsed or certified by TMDB.<br />Thanks to <a href="https://elianiva.com" target="_blank" rel="noreferrer">Dicha</a> and <a href="https://slickeri.us" target="_blank" rel="noreferrer">Faris</a> for feedback and merge requests that helped make the site better.</p>
      <nav className="footer-links" aria-label="Contact and legal">
        <a href="mailto:contact@drepram.com">Contact</a>
        <a href="https://x.com/drepram" target="_blank" rel="noreferrer"><XLogoIcon className="icon" weight="bold" aria-label="X" /> @drepram</a>
        <Link href="/privacy">Privacy policy</Link>
        <Link href="/terms">Terms of use</Link>
        <a href="https://www.themoviedb.org/" target="_blank" rel="noreferrer">About TMDB <ArrowUpRightIcon className="icon" weight="bold" aria-hidden="true" /></a>
      </nav>
    </footer>
  );
}
