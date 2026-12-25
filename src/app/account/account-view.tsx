"use client";

import Link from "next/link";
import { useState } from "react";
import { getApiBase } from "@/lib/api";
import { USERNAME_EVENT } from "@/lib/site-links";
import { formatDate } from "@/lib/stats-format";
import { useSession, type Session } from "@/lib/use-session";

async function send(path: string, method: "POST" | "PATCH", deviceId: string, body: object = {}) {
  const response = await fetch(`${getApiBase()}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
    body: JSON.stringify(body),
  }).catch(() => null);
  const result = await response?.json().catch(() => null);
  if (!response?.ok) throw new Error(result?.message ?? "Something went wrong. Try again.");
  return result;
}

export default function AccountView() {
  const { status, session, deviceId, reload } = useSession(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Something went wrong. Try again.");
      setBusy(false);
    }
  };

  if (status === "error") return <p className="leaderboard-empty">Your account could not be loaded. <button type="button" className="link-button" onClick={reload}>Try again</button></p>;
  if (!session) return <p className="leaderboard-empty">Loading your account…</p>;

  if (session.identity !== "google") {
    const signIn = () => run(async () => {
      const result = await send("/v1/auth/google/start", "POST", deviceId);
      window.location.assign(result.authorizationUrl);
    });
    return (
      <section className="page-section">
        <div className="page-panel">
          <p>Sign in with Google to pick a username, appear on the leaderboard and keep your rating on any device. The games you have already played come with you.</p>
          <button type="button" className="button button-dark page-button" disabled={busy || !session.googleAuthAvailable} onClick={signIn}>
            {!session.googleAuthAvailable ? "Sign-in is not set up yet" : busy ? "Working…" : "Sign in with Google"}
          </button>
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
      </section>
    );
  }

  const signOut = () => run(async () => {
    await send("/v1/auth/logout", "POST", deviceId);
    window.location.assign("/");
  });

  return (
    <>
      <UsernameForm key={session.username ?? ""} session={session} deviceId={deviceId} />
      <section className="page-section">
        <h2>Signed in</h2>
        <div className="page-panel">
          <p>{session.googleProfile?.email}<span className="page-note"> · Only you can see this.</span></p>
          <div className="page-actions">
            <Link className="button" href="/player">Your stats</Link>
            <button type="button" className="button" disabled={busy} onClick={signOut}>Sign out</button>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
      </section>
    </>
  );
}

function UsernameForm({ session, deviceId }: { session: Session; deviceId: string }) {
  const [value, setValue] = useState(session.username ?? "");
  const [saved, setSaved] = useState(session.username);
  const [lockedUntil, setLockedUntil] = useState(session.usernameChangeAt);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const result = await send("/v1/me/username", "PATCH", deviceId, { username: value });
      setSaved(result.username);
      setValue(result.username);
      setLockedUntil(result.usernameChangeAt);
      setMessage({ error: false, text: "Username saved." });
      window.dispatchEvent(new CustomEvent(USERNAME_EVENT, { detail: result.username }));
    } catch (problem) {
      setMessage({ error: true, text: problem instanceof Error ? problem.message : "Something went wrong. Try again." });
    }
    setBusy(false);
  };

  return (
    <section className="page-section">
      <h2>{saved ? "Username" : "Pick a username"}</h2>
      <form className="page-panel" onSubmit={save}>
        <p id="username-help">Shown on the leaderboard and your public stats. 3 to 20 letters, numbers or underscores, starting with a letter.</p>
        <div className="friend-join-row username-row">
          <input aria-label="Username" aria-describedby="username-help" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={20} value={value} onChange={(event) => setValue(event.target.value.replace(/[^A-Za-z0-9_]/g, ""))} />
          <button type="submit" className="button button-dark" disabled={busy || value.length < 3 || value === saved}>{busy ? "Saving…" : "Save"}</button>
        </div>
        {lockedUntil && <p className="page-note">You can pick a different name from {formatDate(lockedUntil)}.</p>}
        <p role="status" className={message?.error ? "form-error" : "page-note"}>{message?.text}</p>
      </form>
    </section>
  );
}
