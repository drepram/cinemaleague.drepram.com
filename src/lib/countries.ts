import countries from "world-countries";

/** Film production names that are not current ISO countries. Same list as the game screen. */
const historicalCodes: Record<string, string> = {
  "East Germany": "DE",
  "West Germany": "DE",
  "Hong Kong SAR China": "HK",
};

const nameByCode = new Map(countries.map((item) => [item.cca2.toUpperCase(), item.name.common]));
const codeByName = new Map(countries.map((item) => [item.name.common, item.cca2.toUpperCase()]));

/** Every ISO 3166-1 alpha-2 code, upper case. Useful for generateStaticParams. */
export const countryCodes: string[] = [...nameByCode.keys()].sort();

export function countryName(code: string | null | undefined): string | null {
  return code ? nameByCode.get(code.trim().toUpperCase()) ?? null : null;
}

/** Upper-case ISO2 code for a country name, including historical aliases. */
export function countryCode(name: string | null | undefined): string | null {
  return name ? historicalCodes[name] ?? codeByName.get(name) ?? null : null;
}

/** flag-icons code for an ISO2 code or a country name. "un" when unknown. */
export function flagCode(country: string): string {
  const code = countryCode(country) ?? (nameByCode.has(country.toUpperCase()) ? country.toUpperCase() : null);
  return code?.toLowerCase() ?? "un";
}

export function countryHref(code: string) {
  return `/country/${code.toLowerCase()}`;
}

const demonymByCode = new Map(countries.map((item) => [item.cca2.toUpperCase(), item.demonyms?.eng?.m]));

/** "An Indonesian guest", or "A guest from X" where there is no word for its people. */
export function guestFrom(code: string, name: string) {
  const demonym = demonymByCode.get(code.toUpperCase());
  if (!demonym) return `A guest from ${name}`;
  // Vowels take "An", except the "you" sound of Ugandan or Ukrainian.
  return `${/^([aeio]|uzbek)/i.test(demonym) ? "An" : "A"} ${demonym} guest`;
}
