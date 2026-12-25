import posthog, { type CaptureResult } from "posthog-js";

let initializedKey: string | null = null;

export type AnalyticsProperties = Record<string, string | number | boolean>;

/**
 * Removes player ids, countries and search text from addresses, wherever an address appears in a value.
 * POSTHOG_DASHBOARD.md promises that none of them are sent.
 */
export function redactAddresses<T>(value: T): T {
  if (typeof value === "string") {
    return value
      .replace(/(\/(?:player|country)\/)[^/?#]+/gi, "$1redacted")
      .replace(/([?&](?:country|opponent|player|q)=)[^&#]*/gi, "$1redacted") as T;
  }
  if (Array.isArray(value)) return value.map(redactAddresses) as T;
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactAddresses(item)])) as T;
  }
  return value;
}

function sanitizeEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return event;
  return {
    ...event,
    properties: redactAddresses(event.properties),
    ...(event.$set && { $set: redactAddresses(event.$set) }),
    ...(event.$set_once && { $set_once: redactAddresses(event.$set_once) }),
  };
}

export function initializeAnalytics() {
  if (typeof window === "undefined") return false;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY?.trim();
  if (!key) return false;
  if (initializedKey === key) return true;

  posthog.init(key, {
    api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com",
    autocapture: false,
    capture_pageview: false,
    capture_pageleave: false,
    disable_session_recording: true,
    person_profiles: "identified_only",
    persistence: "localStorage+cookie",
    respect_dnt: true,
    before_send: sanitizeEvent,
    // Feature flags are unused, and their requests carry the first page address without passing before_send.
    advanced_disable_flags: true,
  });
  initializedKey = key;
  return true;
}

export function trackAnalytics(event: string, properties: AnalyticsProperties = {}) {
  if (!initializedKey) return;
  posthog.capture(event, { app: "cinema-league", ...properties });
}
