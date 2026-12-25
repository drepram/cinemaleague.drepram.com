import Link from "next/link";
import { playerHref } from "@/lib/api";
import { countryHref, countryName, flagCode, guestFrom } from "@/lib/countries";
import type { CountryRef, Opponent, PlayerRef } from "@/lib/stats-types";

/** `country` is an ISO2 code or a country name. Decorative (hidden from screen readers) when the name is printed beside it. */
export function CountryFlag({ country, decorative = false, className = "" }: { country: string; decorative?: boolean; className?: string }) {
  if (!country) return null;
  const classes = `fi fi-${flagCode(country)} st-flag ${className}`;
  return decorative ? <span className={classes} aria-hidden="true" /> : <span className={classes} role="img" aria-label={countryName(country) ?? country} />;
}

export function CountryLink({ country, showFlag = true, className = "" }: { country: CountryRef; showFlag?: boolean; className?: string }) {
  return (
    <Link className={`st-link ${className}`} href={countryHref(country.code)} prefetch={false}>
      {showFlag && <CountryFlag country={country.code} decorative />}
      <span className="st-link-text">{country.name}</span>
    </Link>
  );
}

export function Badge({ children, title }: { children: React.ReactNode; title?: string }) {
  return <span className="st-badge" title={title}>{children}</span>;
}

export function PlayerLink({ player, showFlag = true, className = "" }: { player: PlayerRef; showFlag?: boolean; className?: string }) {
  return (
    <span className={`st-player ${className}`}>
      <a className="st-link" href={playerHref(player.id)}>
        {showFlag && <CountryFlag country={player.country.code} />}
        <span className="st-link-text">{player.handle}</span>
      </a>
    </span>
  );
}

/** "Against [flag] name", linked to the profile. A guest has no name worth showing, only a country. */
export function Against({ opponent }: { opponent: Opponent }) {
  if (opponent.guest) return <><CountryFlag country={opponent.country.code} decorative /> {guestFrom(opponent.country.code, opponent.country.name)}</>;
  return <>Against <PlayerLink player={opponent} /></>;
}
