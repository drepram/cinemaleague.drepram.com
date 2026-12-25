import { describe, expect, it } from "vitest";
import { redactAddresses } from "./analytics";

describe("redactAddresses", () => {
  it("removes player ids, countries and search text from addresses", () => {
    expect(redactAddresses({
      $current_url: "https://example.test/country/id?mode=world",
      $pathname: "/player/66164aaf",
      $referrer: "https://example.test/leaderboard?mode=mixed&country=ID&q=someone&page=2",
      nested: ["/player?opponent=JP"],
    })).toEqual({
      $current_url: "https://example.test/country/redacted?mode=world",
      $pathname: "/player/redacted",
      $referrer: "https://example.test/leaderboard?mode=mixed&country=redacted&q=redacted&page=2",
      nested: ["/player?opponent=redacted"],
    });
  });

  it("leaves other values alone", () => {
    expect(redactAddresses({ path: "/leaderboard", round_number: 2 })).toEqual({ path: "/leaderboard", round_number: 2 });
  });
});
