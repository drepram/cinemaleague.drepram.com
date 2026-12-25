"use client";

import { useCallback, useEffect, useState } from "react";
import { getApiBase } from "@/lib/api";

const DEVICE_KEY = "cinenations-device-id";
/** The home page moves these hosts' device id to the canonical domain. */
const legacyHosts = new Set(["cinenations.drepram.com", "cl.drepram.com"]);

export type OwnPlayer = { status: "loading" | "ready" | "error"; id: string | null; retry: () => void };

/**
 * The visitor's own player id, from the same guest session call as the home page.
 * With `create` false a visitor without a device id is left without one (and without a profile).
 */
export function useOwnPlayer(create: boolean): OwnPlayer {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; status: "ready" | "error"; id: string | null } | null>(null);
  const key = `${create}:${attempt}`;

  useEffect(() => {
    let stopped = false;
    const settle = (status: "ready" | "error", id: string | null) => { if (!stopped) setResult({ key: `${create}:${attempt}`, status, id }); };
    const load = async () => {
      if (legacyHosts.has(window.location.hostname.toLowerCase())) {
        if (create) window.location.replace("/");
        else settle("ready", null);
        return;
      }
      let deviceId = window.localStorage.getItem(DEVICE_KEY);
      if (!deviceId) {
        if (!create) return settle("ready", null);
        deviceId = window.crypto.randomUUID();
        window.localStorage.setItem(DEVICE_KEY, deviceId);
      }
      const response = await fetch(`${getApiBase()}/v1/guest/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
        body: "{}",
      });
      if (!response.ok) throw new Error("Guest session unavailable");
      const session = (await response.json()) as { playerId?: unknown };
      if (typeof session.playerId !== "string") throw new Error("Guest session unavailable");
      settle("ready", session.playerId.toLowerCase());
    };
    load().catch(() => settle("error", null));
    return () => { stopped = true; };
  }, [create, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return result?.key === key ? { status: result.status, id: result.id, retry } : { status: "loading", id: null, retry };
}
