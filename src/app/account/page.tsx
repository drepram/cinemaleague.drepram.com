import type { Metadata } from "next";
import { siteLinks } from "@/lib/site-links";
import SiteShell from "@/components/site-shell";
import AccountView from "./account-view";

export const metadata: Metadata = { title: "Your account", robots: { index: false, follow: false } };

export default function AccountPage() {
  return (
    <SiteShell navLinks={[{ href: "/", label: "Play" }, ...siteLinks]}>
      <h1 className="page-title">Your account</h1>
      <AccountView />
    </SiteShell>
  );
}
