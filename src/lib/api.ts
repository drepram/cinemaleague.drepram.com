"use client";

import { useCallback, useEffect, useState } from "react";

/** Same rule as the game: the local API on port 4100 during development, the configured origin otherwise. */
export function getApiBase() {
  if (typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname)) return `http://${window.location.hostname}:4100`;
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return "";
}

export type QueryParams = Record<string, string | number | null | undefined>;

/** Appends query parameters, skipping empty values and the "all" default of mode and range. */
export function withQuery(path: string, params: QueryParams = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === "") continue;
    if ((key === "mode" || key === "range") && value === "all") continue;
    query.set(key, String(value));
  }
  const text = query.toString();
  if (!text) return path;
  return `${path}${path.includes("?") ? "&" : "?"}${text}`;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${getApiBase()}${path}`, { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(0, "Could not reach the server. Check your connection.");
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(response.status, body?.message ?? "Something went wrong. Try again.");
  }
  return (await response.json()) as T;
}

export type ApiStatus = "loading" | "ready" | "error" | "not-found";

export type ApiState<T> = {
  status: ApiStatus;
  /** The last good response. Kept while the same path reloads with new query parameters. */
  data: T | null;
  error: ApiError | null;
  retry: () => void;
};

const pathOf = (url: string) => url.split("?")[0];

/**
 * GET a JSON route. `path` starts with "/v1/"; pass null while it is not known yet (status stays "loading").
 * The request is aborted when the path changes or the component unmounts.
 */
export function useApi<T>(path: string | null): ApiState<T> {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ path: string; attempt: number; error: ApiError | null } | null>(null);
  const [loaded, setLoaded] = useState<{ path: string; data: T } | null>(null);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    apiGet<T>(path, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        setLoaded({ path, data });
        setResult({ path, attempt, error: null });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setResult({ path, attempt, error: error instanceof ApiError ? error : new ApiError(0, "Something went wrong. Try again.") });
      },
    );
    return () => controller.abort();
  }, [path, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const settled = path !== null && result?.path === path && result.attempt === attempt;
  const error = settled ? result.error : null;
  const data = path && loaded && pathOf(loaded.path) === pathOf(path) && error?.status !== 404 ? loaded.data : null;
  const status: ApiStatus = !settled ? "loading" : error ? (error.status === 404 ? "not-found" : "error") : "ready";
  return { status, data, error, retry };
}

/** A player page, or your own without an id. Link to one with `<a>`: the router does not know `/player/<id>`. */
export function playerHref(id: string | null, params: QueryParams = {}) {
  return withQuery(id ? `/player/${encodeURIComponent(id)}` : "/player", params);
}
