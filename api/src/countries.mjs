import countries from "world-countries";

export const countryNames = new Set(countries.map((country) => country.name.common));

const nameByCode = new Map(countries.map((country) => [country.cca2.toUpperCase(), country.name.common]));

const codeByName = new Map(countries.map((country) => [country.name.common, country.cca2.toUpperCase()]));

/** The database stores common names; "ZZ" marks a legacy value that has no ISO code. */
export function countryRefFromName(name) {
  return { code: codeByName.get(name) ?? "ZZ", name };
}

export function countryFromIsoCode(value) {
  if (typeof value !== "string") return null;
  return nameByCode.get(value.trim().toUpperCase()) ?? null;
}

export function countryFromRequestIp(request) {
  return countryFromIsoCode(request.headers["cf-ipcountry"]) ?? "Indonesia";
}
