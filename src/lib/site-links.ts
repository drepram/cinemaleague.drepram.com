export type NavLink = { label: string; href: string } | { label: string; items: { label: string; href: string }[] };

/** Fired with the new name so the header, which loaded its own copy of the session, can follow. */
export const USERNAME_EVENT = "cinema-league:username";

export const siteLinks: NavLink[] = [{ label: "Leaderboard", items: [{ href: "/leaderboard", label: "Players" }, { href: "/#table", label: "Countries" }] }];
