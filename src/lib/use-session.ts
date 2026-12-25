"use client";

import { useCallback, useEffect, useState } from "react";
import { getApiBase } from "@/lib/api";

const DEVICE_KEY = "cinenations-device-id";
/** The home page moves these hosts' device id to the canonical domain. */
const legacyHosts = new Set(["cinenations.drepram.com", "cl.drepram.com"]);

export type Session = {
  playerId: string;
  countryCode: string;
  identity: "guest" | "google";
  googleProfile: { email: string; displayName: string | null } | null;
  googleAuthAvailable: boolean;
  username: string | null;
  usernameChangeAt: string | null;
};

export type SessionState = { status: "loading" | "ready" | "error"; session: Session | null; deviceId: string; reload: () => void };

/** Who is visiting. With `create` false a first-time visitor is not given a profile. */
export function useSession(create: boolean): SessionState {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<Omit<SessionState, "reload">>({ status: "loading", session: null, deviceId: "" });

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      if (legacyHosts.has(window.location.hostname.toLowerCase())) return window.location.replace("/");
      let deviceId = window.localStorage.getItem(DEVICE_KEY);
      if (!deviceId) {
        if (!create) return setState({ status: "ready", session: null, deviceId: "" });
        deviceId = window.crypto.randomUUID();
        window.localStorage.setItem(DEVICE_KEY, deviceId);
      }
      const response = await fetch(`${getApiBase()}/v1/guest/session`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
        body: "{}",
      });
      if (!response.ok) throw new Error("Session unavailable");
      const session = (await response.json()) as Session;
      if (!stopped) setState({ status: "ready", session, deviceId });
    };
    load().catch(() => { if (!stopped) setState({ status: "error", session: null, deviceId: "" }); });
    return () => { stopped = true; };
  }, [create, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  return { ...state, reload };
}
