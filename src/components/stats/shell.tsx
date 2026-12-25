import SiteShell from "@/components/site-shell";
import { siteLinks, type NavLink } from "@/lib/site-links";

export type { NavLink };

/** The site's header and footer around a stats page. */
export function StatsShell({ children, navLinks = [{ href: "/", label: "Play" }, ...siteLinks] }: { children: React.ReactNode; navLinks?: NavLink[] }) {
  return (
    <SiteShell navLinks={navLinks}>
      <div className="st-shell">{children}</div>
    </SiteShell>
  );
}
