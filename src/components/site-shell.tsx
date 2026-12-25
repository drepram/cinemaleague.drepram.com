"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ListIcon, UserCircleIcon, XIcon } from "@phosphor-icons/react";
import BrandMark from "@/components/brand-mark";
import NavDropdown from "@/components/nav-dropdown";
import SiteFooter from "@/components/site-footer";
import TipLayer from "@/components/tip-layer";
import { siteLinks, USERNAME_EVENT, type NavLink } from "@/lib/site-links";
import { useSession } from "@/lib/use-session";

/** The home page's header and footer around every other page of the site. */
export default function SiteShell({ children, navLinks = siteLinks }: { children: React.ReactNode; navLinks?: NavLink[] }) {
  const [open, setOpen] = useState(false);
  const { session } = useSession(false);
  const signedIn = session?.identity === "google";
  const [renamed, setRenamed] = useState<string | null>(null);
  useEffect(() => {
    const follow = (event: Event) => setRenamed((event as CustomEvent<string>).detail);
    window.addEventListener(USERNAME_EVENT, follow);
    return () => window.removeEventListener(USERNAME_EVENT, follow);
  }, []);
  return (
    <div className="app-shell home-mode page-shell">
      <header className="topbar">
        <Link className="brand" href="/" aria-label="Cinema League home">
          <BrandMark />
          <span>Cinema League</span>
        </Link>
        <nav className={open ? "mobile-nav-open" : ""} aria-label="Main navigation">
          {navLinks.map((link) => "items" in link ? (
            <NavDropdown key={link.label} label={link.label}>
              {link.items.map((item) => <Link key={item.href} href={item.href} onClick={() => setOpen(false)}>{item.label}</Link>)}
            </NavDropdown>
          ) : <Link key={link.href} href={link.href} onClick={() => setOpen(false)}>{link.label}</Link>)}
        </nav>
        <Link className="header-profile-button" href="/account" aria-label={signedIn ? "Your account" : "Sign in"}>
          <UserCircleIcon className="icon" weight={signedIn ? "fill" : "bold"} aria-hidden="true" />
          <span>{signedIn ? renamed ?? session.username ?? "Account" : "Sign in"}</span>
        </Link>
        <button className="nav-menu-button" type="button" aria-label={open ? "Close navigation" : "Open navigation"} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? <XIcon className="icon" weight="bold" aria-hidden="true" /> : <ListIcon className="icon" weight="bold" aria-hidden="true" />}
        </button>
      </header>
      <main className="page-main">{children}</main>
      <SiteFooter />
      <TipLayer />
    </div>
  );
}
