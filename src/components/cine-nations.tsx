"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, ExportIcon, ListIcon, UserCircleIcon, UsersThreeIcon, XIcon, XLogoIcon } from "@phosphor-icons/react";
import { MAX_VOLUME, MusicSwitch, VolumeControl } from "@/components/audio-controls";
import BrandMark from "@/components/brand-mark";
import Confetti from "@/components/confetti";
import CountryFlag, { countryFlagEmoji } from "@/components/country-flag";
import CountryRankings, { type BoardEntry } from "@/components/country-rankings";
import { FLIGHT_MS, FlyingPoints, PointsLeft, RoundMarks, ScorePoints } from "@/components/match-score";
import ModeIcon from "@/components/mode-icon";
import PlayerStats, { type ApiRating } from "@/components/player-stats";
import RatingResult, { type RatingChange } from "@/components/rating-result";
import ResultStreak from "@/components/result-streak";
import StreakChip from "@/components/streak-chip";
import NavDropdown from "@/components/nav-dropdown";
import SiteFooter from "@/components/site-footer";
import TipLayer from "@/components/tip-layer";
import { trackAnalytics } from "@/lib/analytics";
import { countryCode, countryHref } from "@/lib/countries";
import { modes, ROUND_DURATION_SECONDS, type BaseGameMode, type GameMode } from "@/lib/game";
import { appendShareUrl, buildResultMessage as makeResultMessage } from "@/lib/share-copy";
import { SOCIAL_CARD_SHARE_URL } from "@/lib/site-metadata";

const MUSIC_VOLUME = 0.1;

type Screen = "home" | "queue" | "match" | "result";
type RoundReview = { index: number; prompt: string; filmTitle?: string; filmYear?: number; options: string[]; answerIndex: number; you: { optionIndex: number; correct: boolean; points: number }; opponent: { optionIndex: number; correct: boolean; points: number } };
type LiveState = {
  id: string;
  status: "active" | "completed";
  mode: GameMode;
  roundIndex?: number;
  deadlineAt?: string;
  question?: { index: number; mode: BaseGameMode; prompt: string; options: string[]; film: { id: number; backdropPath: string } };
  you?: { id?: string; country: string; score: number; correct?: number; answered: boolean; optionIndex?: number | null };
  opponent?: { country: string; score: number; correct?: number; answered: boolean };
  score?: { you: number; opponent: number };
  rated?: boolean;
  forfeited?: boolean;
  youForfeited?: boolean;
  ratingSettled?: boolean;
  ratingReason?: string | null;
  version?: number;
  ratings?: { scope: "player" | "country"; subject_id: string; before_rating: number; after_rating: number; delta: number; is_best?: boolean }[];
  roundReview?: RoundReview | null;
  finishedRounds?: { you: boolean; opponent: boolean }[];
  roundResults?: RoundReview[];
};
type RematchProposal = { mode: GameMode; yourMode: GameMode | null; opponentMode: GameMode | null; modeMismatch: boolean; youRequested: boolean; opponentRequested: boolean };
type GoogleProfile = { email: string; displayName: string | null; avatarUrl: string | null };

const canonicalHost = "cinemaleague.drepram.com";
const legacyHosts = new Set(["cinenations.drepram.com", "cl.drepram.com"]);
const migrationHashPrefix = "#cinema-league-migrate=";
const transferableLocalStorageKeys = [
  "cinenations-device-id",
  "cinenations-sound-effects",
  "cinenations-volume",
  "cinenations-music-v3",
];
// Keeps the selected category across a visit to a stats page.
const RETURN_MODE_KEY = "cinema-league-return-mode";

function triggerHaptic(pattern: number | number[]) {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") navigator.vibrate(pattern);
}

function getApiBase() {
  if (typeof window !== "undefined" && ["localhost", "127.0.0.1"].includes(window.location.hostname)) return `http://${window.location.hostname}:4100`;
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return "";
}

/** Right answers in a row, up to the latest finished round. */
function answerStreak(rounds: LiveState["finishedRounds"] = []) {
  const lastWrong = rounds.map((round) => round.you).lastIndexOf(false);
  return rounds.length - 1 - lastWrong;
}

function ReviewPick({ pick, options, country }: { pick: RoundReview["you"]; options: string[]; country: string }) {
  return (
    <p className={pick.correct ? "round-review-pick-correct" : "round-review-pick-wrong"}>
      <CountryFlag country={country} /> {pick.optionIndex >= 0 ? options[pick.optionIndex] : "Timed out"}
      <span>{pick.correct ? <>+{pick.points} <CheckIcon className="icon" weight="bold" aria-label="correct" /></> : <XIcon className="icon" weight="bold" aria-label="incorrect" />}</span>
    </p>
  );
}

function RoundReviewCard({ review, youCountry, opponentCountry }: { review: RoundReview; youCountry: string; opponentCountry: string }) {
  const correctAnswer = review.options[review.answerIndex] ?? "Unavailable";
  return (
    <article className="round-review">
      <div className="round-review-heading">
        <strong>{review.prompt}</strong>
        <p>Correct answer: {correctAnswer}{review.filmTitle && review.filmTitle !== correctAnswer ? ` · Film: ${review.filmTitle}${review.filmYear ? ` (${review.filmYear})` : ""}` : review.filmYear ? ` (${review.filmYear})` : ""}</p>
      </div>
      <div className="round-review-picks">
        <ReviewPick pick={review.you} options={review.options} country={youCountry} />
        <ReviewPick pick={review.opponent} options={review.options} country={opponentCountry} />
      </div>
    </article>
  );
}

export default function CinemaLeague() {
  const [mode, setMode] = useState<GameMode>("mixed");
  const [country, setCountry] = useState("");
  const [googleProfile, setGoogleProfile] = useState<GoogleProfile | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [googleAuthStatus, setGoogleAuthStatus] = useState<"checking" | "available" | "not-configured" | "unavailable">("checking");
  const [authBusy, setAuthBusy] = useState(false);
  const [screen, setScreen] = useState<Screen>("home");
  const [roundIndex, setRoundIndex] = useState(0);
  const [seconds, setSeconds] = useState(15);
  const [selected, setSelected] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const [opponentScore, setOpponentScore] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);
  const [opponentCorrectCount, setOpponentCorrectCount] = useState(0);
  const [opponent, setOpponent] = useState("France");
  const [deviceId, setDeviceId] = useState("");
  const [apiBase, setApiBase] = useState("");
  const [apiPlayerId, setApiPlayerId] = useState("");
  const [apiRatings, setApiRatings] = useState<Record<string, ApiRating>>({});
  const [countryLeaderboard, setCountryLeaderboard] = useState<BoardEntry[]>([]);
  const [ownCountry, setOwnCountry] = useState<BoardEntry | null>(null);
  const [leaderboardState, setLeaderboardState] = useState<"loading" | "loaded" | "unavailable">("loading");
  const [queueMode, setQueueMode] = useState<GameMode | null>(null);
  const [liveMatchId, setLiveMatchId] = useState("");
  const [liveState, setLiveState] = useState<LiveState | null>(null);
  const [roundReview, setRoundReview] = useState<RoundReview | null>(null);
  const [roundResults, setRoundResults] = useState<RoundReview[]>([]);
  const [notice, setNotice] = useState("");
  const [isPairing, setIsPairing] = useState(false);
  const [ratingChange, setRatingChange] = useState<RatingChange | null>(null);
  const [friendPanelOpen, setFriendPanelOpen] = useState(false);
  const [friendJoinCode, setFriendJoinCode] = useState("");
  const [pendingInviteCode, setPendingInviteCode] = useState("");
  const [friendCode, setFriendCode] = useState("");
  const [friendInviteLink, setFriendInviteLink] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [rematchState, setRematchState] = useState<"idle" | "waiting" | "opponent" | "unavailable">("idle");
  const [rematchProposal, setRematchProposal] = useState<RematchProposal | null>(null);
  const [resultModeEdited, setResultModeEdited] = useState(false);
  const [pendingRematchMode, setPendingRematchMode] = useState<GameMode | null>(null);
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [volume, setVolume] = useState(MAX_VOLUME);
  const [musicEnabled, setMusicEnabled] = useState(true);
  const [musicPlaybackActive, setMusicPlaybackActive] = useState(false);
  const [audioPreferencesLoaded, setAudioPreferencesLoaded] = useState(false);
  const answerRef = useRef(false);
  const liveStateRef = useRef<LiveState | null>(null);
  const liveResultRef = useRef(false);
  const rematchBusyRef = useRef(false);
  const trackedRematchIdsRef = useRef(new Set<string>());
  const musicAudioRef = useRef<HTMLAudioElement>(null);
  const confirmSoundRef = useRef<HTMLAudioElement>(null);
  const correctSoundRef = useRef<HTMLAudioElement>(null);
  const wrongSoundRef = useRef<HTMLAudioElement>(null);
  const matchWinSoundRef = useRef<HTMLAudioElement>(null);
  const volumeRef = useRef(MAX_VOLUME);
  const volumeBeforeMuteRef = useRef(MAX_VOLUME);
  const pressedControlRef = useRef<Element | null>(null);
  const pointsLeftRef = useRef<HTMLSpanElement>(null);
  const yourScoreRef = useRef<HTMLSpanElement>(null);
  const lastTimerCueRef = useRef<number | null>(null);
  const shareTemplateIndexRef = useRef(0);
  const selectedMode = modes.find((item) => item.id === mode) ?? modes[0];
  const categoryRematchUpdatePending = resultModeEdited && (!rematchProposal?.yourMode || mode !== rematchProposal.yourMode);
  const rematchProposalText = (() => {
    if (!rematchProposal) return "";
    if (rematchProposal.modeMismatch) {
      const proposedModes = [rematchProposal.yourMode, rematchProposal.opponentMode]
        .filter((value): value is GameMode => Boolean(value))
        .sort((a, b) => modes.findIndex((item) => item.id === a) - modes.findIndex((item) => item.id === b));
      const names = [...new Set(proposedModes)].map((value) => modes.find((item) => item.id === value)?.name ?? value);
      return `Category proposals differ (${names.join(" / ")}). Choose one category and click Rematch; both players must agree.`;
    }
    const proposalName = modes.find((item) => item.id === rematchProposal.mode)?.name ?? selectedMode.name;
    return `Rematch proposed in ${proposalName}. It starts when both players agree.`;
  })();
  const ownCountryCode = countryCode(country);
  const ownCountryListed = countryLeaderboard.some((entry) => countryCode(entry.country) === ownCountryCode);
  const countryQuery = ownCountryCode ? `&country=${ownCountryCode}` : "";
  const ownCountryRow = ownCountry && countryCode(ownCountry.country) === ownCountryCode ? ownCountry : null;
  // Leaving the home screen now would strand a match or invite that is still being set up.
  const statsLinksBlocked = isPairing || Boolean(pendingInviteCode);
  const openStatsPage = (event: React.MouseEvent) => {
    if (statsLinksBlocked) return event.preventDefault();
    window.sessionStorage.setItem(RETURN_MODE_KEY, mode);
    // So that Back lands on the section the visitor left from.
    const section = event.currentTarget.closest("section[id]")?.id;
    if (section) window.history.replaceState(window.history.state, "", `#${section}`);
  };
  const activeQuestion = liveState?.question;
  const activeFilm = activeQuestion?.film;
  const musicToggleLabel = musicEnabled ? (musicPlaybackActive ? "Turn music off" : "Start music") : "Turn music on";

  const changeVolume = useCallback((next: number) => {
    if (next > 0) volumeBeforeMuteRef.current = next;
    volumeRef.current = next;
    setVolume(next);
    window.localStorage.setItem("cinenations-volume", String(next));
  }, []);

  const playAudioClip = useCallback((audio: HTMLAudioElement | null, volumeScale = 1, playbackRate = 1) => {
    if (volumeRef.current === 0 || !audio) return;
    audio.currentTime = 0;
    audio.volume = volumeScale * volumeRef.current / MAX_VOLUME;
    audio.preservesPitch = false;
    audio.playbackRate = playbackRate;
    // iOS can block sound on press. Then the click plays it instead.
    void audio.play().catch(() => { pressedControlRef.current = null; });
  }, []);

  // The sound rises a little with each right answer in a row.
  const playAnswerFeedback = useCallback((correct: boolean, streak = 1) => {
    if (correct) playAudioClip(correctSoundRef.current, 1, 1 + (streak - 1) * 0.07);
    else playAudioClip(wrongSoundRef.current);
  }, [playAudioClip]);

  const playMatchWin = useCallback(() => {
    const audio = matchWinSoundRef.current;
    if (!audio) return;
    playAudioClip(audio);
  }, [playAudioClip]);

  const playTap = useCallback(() => {
    triggerHaptic(8);
    playAudioClip(confirmSoundRef.current, 0.8);
  }, [playAudioClip]);

  useEffect(() => {
    const hostname = window.location.hostname.toLowerCase();
    if (legacyHosts.has(hostname)) {
      const data = Object.fromEntries(transferableLocalStorageKeys
        .map((key) => [key, window.localStorage.getItem(key)] as const)
        .filter((entry): entry is readonly [string, string] => entry[1] !== null));
      const target = new URL(window.location.href);
      target.hostname = canonicalHost;
      target.hash = `cinema-league-migrate=${encodeURIComponent(JSON.stringify(data))}`;
      window.location.replace(target.toString());
      return;
    }
    if (hostname === canonicalHost && window.location.hash.startsWith(migrationHashPrefix)) {
      try {
        const data = JSON.parse(decodeURIComponent(window.location.hash.slice(migrationHashPrefix.length))) as Record<string, unknown>;
        for (const key of transferableLocalStorageKeys) {
          if (typeof data[key] === "string") window.localStorage.setItem(key, data[key]);
        }
      } catch {
        // Ignore malformed transfer data and let the normal first-visit setup run.
      }
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("google");
    if (!result) return;
    setNotice(result === "success" ? "Your Google profile is ready across devices." : result === "cancelled" ? "Google sign-in was cancelled." : "Google sign-in could not be completed. Try again.");
    params.delete("google");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  }, []);

  useEffect(() => {
    if (legacyHosts.has(window.location.hostname.toLowerCase())) return;
    window.localStorage.removeItem("cinenations-country");
    window.localStorage.removeItem("cinenations-country-manual");
    let id = window.localStorage.getItem("cinenations-device-id");
    if (!id) {
      id = window.crypto.randomUUID();
      window.localStorage.setItem("cinenations-device-id", id);
    }
    setDeviceId(id);
    setApiBase(getApiBase());
  }, []);

  useEffect(() => {
    if (legacyHosts.has(window.location.hostname.toLowerCase())) return;
    const storedVolume = window.localStorage.getItem("cinenations-volume");
    // Players who muted sound effects before the volume slider stay muted.
    const mutedBefore = window.localStorage.getItem("cinenations-sound-effects") === "false";
    const initialVolume = storedVolume === null ? (mutedBefore ? 0 : MAX_VOLUME) : Math.round(Number(storedVolume));
    const storedMusic = window.localStorage.getItem("cinenations-music-v3");
    if (initialVolume >= 0 && initialVolume <= MAX_VOLUME) changeVolume(initialVolume);
    if (storedMusic !== null) setMusicEnabled(storedMusic === "true");
    setAudioPreferencesLoaded(true);
  }, [changeVolume]);

  useEffect(() => {
    if (!audioPreferencesLoaded) return;
    window.localStorage.setItem("cinenations-music-v3", String(musicEnabled));
  }, [audioPreferencesLoaded, musicEnabled]);

  useEffect(() => {
    const music = musicAudioRef.current;
    if (!music) return;
    music.volume = MUSIC_VOLUME * volume / MAX_VOLUME;
    // iOS ignores volume but not muted.
    music.muted = volume === 0;
  }, [volume]);

  useEffect(() => {
    if (!audioPreferencesLoaded) return;
    const music = musicAudioRef.current;
    if (!music) return;
    if (musicEnabled) {
      void music.play().catch(() => {});
    } else {
      music.pause();
      if (!musicEnabled) music.currentTime = 0;
    }
  }, [audioPreferencesLoaded, musicEnabled]);

  const toggleMusic = () => {
    const audio = musicAudioRef.current;
    if (musicEnabled && audio?.paused) {
      void audio.play().catch(() => {});
      return;
    }
    const nextEnabled = !musicEnabled;
    setMusicEnabled(nextEnabled);
    if (!audio) return;
    if (nextEnabled) {
      void audio.play().catch(() => {});
    } else if (!nextEnabled) {
      audio.pause();
      audio.currentTime = 0;
    }
  };

  const signInWithGoogle = async () => {
    if (googleAuthStatus !== "available") return setNotice(googleAuthStatus === "not-configured" ? "Google sign-in is not configured yet." : "Your profile is still loading. Try again in a moment.");
    if (!apiBase || !deviceId) return setNotice("Your guest profile is still loading. Try again in a moment.");
    setAuthBusy(true);
    setNotice("");
    try {
      const response = await fetch(`${apiBase}/v1/auth/google/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
        body: "{}",
      });
      const result = await response.json();
      if (!response.ok || typeof result.authorizationUrl !== "string") throw new Error(result.message ?? "Google sign-in could not be started.");
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      setAuthBusy(false);
      setNotice(error instanceof Error ? error.message : "Google sign-in could not be started.");
    }
  };

  useEffect(() => {
    const saved = window.sessionStorage.getItem(RETURN_MODE_KEY);
    window.sessionStorage.removeItem(RETURN_MODE_KEY);
    const savedMode = modes.find((item) => item.id === saved);
    if (savedMode) setMode(savedMode.id);
  }, []);

  // The browser jumps to a #section before the table rows have loaded, when the page is still too short.
  // Scroll again once they arrive, unless the visitor has started scrolling.
  const returnSectionRef = useRef("");
  useEffect(() => {
    const hash = window.location.hash;
    returnSectionRef.current = hash === "#table" || hash === "#device-stats" ? hash.slice(1) : "";
    const cancel = () => { returnSectionRef.current = ""; };
    const events = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    events.forEach((name) => window.addEventListener(name, cancel, { once: true, passive: true }));
    return () => events.forEach((name) => window.removeEventListener(name, cancel));
  }, []);

  useEffect(() => {
    if (leaderboardState !== "loaded" || !returnSectionRef.current) return;
    document.getElementById(returnSectionRef.current)?.scrollIntoView();
    returnSectionRef.current = "";
  }, [leaderboardState]);

  useEffect(() => {
    if (!apiBase || !deviceId) return;
    let stopped = false;
    fetch(`${apiBase}/v1/guest/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
      body: "{}",
    }).then(async (response) => {
      if (!response.ok) throw new Error("Guest session unavailable");
      const session = await response.json();
      if (stopped) return;
      setApiPlayerId(session.playerId);
      setApiRatings(session.ratings ?? {});
      setGoogleProfile(session.googleProfile ?? null);
      setUsername(session.username ?? null);
      setGoogleAuthStatus(session.googleAuthAvailable === true ? "available" : "not-configured");
      if (session.countryCode) setCountry(session.countryCode);
    }).catch(() => {
      if (!stopped) {
        setApiPlayerId("");
        setGoogleAuthStatus("unavailable");
      }
    });
    return () => { stopped = true; };
  }, [apiBase, deviceId]);

  useEffect(() => {
    if (!apiBase) {
      setCountryLeaderboard([]);
      setLeaderboardState("unavailable");
      return;
    }
    if (screen !== "home") return;
    let stopped = false;
    let busy = false;
    let hasLoaded = false;
    setLeaderboardState("loading");
    const refreshLeaderboard = async () => {
      if (stopped || busy || document.visibilityState === "hidden") return;
      busy = true;
      try {
        const response = await fetch(`${apiBase}/v1/leaderboard?scope=countries&mode=${mode}&limit=100${countryQuery}`);
        if (!response.ok) throw new Error("Leaderboard unavailable");
        const result = await response.json();
        if (!stopped) {
          hasLoaded = true;
          setCountryLeaderboard(result.entries ?? []);
          setOwnCountry(result.own ?? null);
          setLeaderboardState("loaded");
        }
      } catch {
        if (!stopped && !hasLoaded) {
          setCountryLeaderboard([]);
          setLeaderboardState("unavailable");
        }
      } finally {
        busy = false;
      }
    };
    const refreshWhenVisible = () => { if (document.visibilityState === "visible") void refreshLeaderboard(); };
    void refreshLeaderboard();
    const interval = window.setInterval(() => { void refreshLeaderboard(); }, 15_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      stopped = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [apiBase, mode, screen, countryQuery]);

  const fetchLiveState = useCallback(async (matchId: string) => {
    const response = await fetch(`${apiBase}/v1/matches/${matchId}`, { headers: { "X-Device-ID": deviceId } });
    if (!response.ok) throw new Error("Could not read the live match state.");
    return response.json() as Promise<LiveState>;
  }, [apiBase, deviceId]);

  const refreshRatings = useCallback(() => {
    fetch(`${apiBase}/v1/me`, { headers: { "X-Device-ID": deviceId } })
      .then((response) => response.ok ? response.json() : null)
      .then((profile) => { if (profile?.ratings) setApiRatings(profile.ratings); })
      .catch(() => {});
  }, [apiBase, deviceId]);

  const applyLiveState = useCallback((next: LiveState) => {
    const previous = liveStateRef.current;
    if (previous?.id === next.id && previous.version !== undefined && next.version !== undefined && next.version < previous.version) return;
    if (next.status === "active" && previous?.id !== next.id) {
      trackAnalytics("match_started", { game_mode: next.mode, is_rated: next.rated !== false });
    }
    if (next.roundIndex !== undefined && next.roundIndex !== previous?.roundIndex) {
      setSelected(null);
      answerRef.current = false;
    }
    if (next.you?.answered && next.you.optionIndex !== undefined && next.you.optionIndex !== null && next.you.optionIndex >= 0) {
      const selectedOption = next.question?.options[next.you.optionIndex];
      if (selectedOption) setSelected(selectedOption);
      answerRef.current = true;
    }
    liveStateRef.current = next;
    setLiveState(next);
    if (next.roundReview?.index !== previous?.roundReview?.index) {
      const review = next.roundReview ?? null;
      if (review) {
        triggerHaptic(review.you.correct ? [16, 35, 22] : [60, 35, 60]);
        playAnswerFeedback(review.you.correct, answerStreak(next.finishedRounds));
      }
      setRoundReview(review);
    }
    setMode(next.mode);
    if (next.roundIndex !== undefined) setRoundIndex(next.roundIndex);
    setScore(next.you?.score ?? next.score?.you ?? 0);
    setOpponentScore(next.opponent?.score ?? next.score?.opponent ?? 0);
    setCorrectCount(next.you?.correct ?? 0);
    setOpponentCorrectCount(next.opponent?.correct ?? 0);
    if (next.opponent?.country) setOpponent(next.opponent.country);
    if (next.deadlineAt) setSeconds(Math.max(0, Math.ceil((new Date(next.deadlineAt).getTime() - Date.now()) / 1000)));
    if (next.status === "completed") {
      if (previous?.status !== "completed") {
        const youScore = next.you?.score ?? next.score?.you ?? 0;
        const rivalScore = next.opponent?.score ?? next.score?.opponent ?? 0;
        trackAnalytics("match_completed", {
          game_mode: next.mode,
          is_rated: next.rated !== false,
          outcome: youScore > rivalScore ? "win" : youScore === rivalScore ? "draw" : "loss",
          right_answers: next.you?.correct ?? 0,
          was_forfeited: Boolean(next.forfeited),
        });
        if (youScore > rivalScore) {
          triggerHaptic([18, 35, 18, 35, 60]);
          playMatchWin();
        } else if (youScore < rivalScore) {
          triggerHaptic([55, 35, 55]);
          playAnswerFeedback(false);
        } else {
          triggerHaptic([18, 40, 18]);
        }
        setRematchState("idle");
        setRematchProposal(null);
        setResultModeEdited(false);
        setPendingRematchMode(null);
      }
      setRoundResults(next.roundResults ?? []);
      const playerId = next.you?.id ?? apiPlayerId;
      const playerRatingEvent = next.ratings?.find((event) => event.scope === "player" && event.subject_id === playerId);
      if (playerRatingEvent) setRatingChange({ before: playerRatingEvent.before_rating, after: playerRatingEvent.after_rating, delta: playerRatingEvent.delta, isBest: playerRatingEvent.is_best === true });
      setScreen("result");
      if (apiBase && next.rated !== false) {
        fetch(`${apiBase}/v1/leaderboard?scope=countries&mode=${next.mode}&limit=100${countryQuery}`)
          .then(async (response) => response.ok ? response.json() : null)
          .then((result) => { if (result?.entries) { setCountryLeaderboard(result.entries); setOwnCountry(result.own ?? null); setLeaderboardState("loaded"); } })
          .catch(() => {});
      }
      if (next.rated !== false && !liveResultRef.current && apiBase && deviceId) {
        liveResultRef.current = true;
        refreshRatings();
      }
    }
  }, [apiBase, apiPlayerId, deviceId, playAnswerFeedback, playMatchWin, refreshRatings, countryQuery]);

  const enterRematch = useCallback(async (matchId: string) => {
    setLiveMatchId(matchId);
    liveStateRef.current = null;
    liveResultRef.current = false;
    answerRef.current = false;
    setRatingChange(null);
    setRoundReview(null);
    setRoundResults([]);
    setRoundIndex(0);
    setSelected(null);
    setRematchState("idle");
    setRematchProposal(null);
    setResultModeEdited(false);
    setPendingRematchMode(null);
    setCategoryPickerOpen(false);
    setScreen("match");
    const next = await fetchLiveState(matchId);
    if (!trackedRematchIdsRef.current.has(matchId)) {
      trackedRematchIdsRef.current.add(matchId);
      trackAnalytics("rematch_started", { game_mode: next.mode, is_rated: next.rated !== false });
    }
    applyLiveState(next);
  }, [applyLiveState, fetchLiveState]);

  useEffect(() => {
    if (screen !== "result" || !liveMatchId || !apiBase || !deviceId) return;
    let stopped = false;
    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const response = await fetch(`${apiBase}/v1/matches/${liveMatchId}/rematch`, { headers: { "X-Device-ID": deviceId } });
        if (!response.ok) return;
        const result = await response.json();
        if (stopped) return;
        if (result.status === "matched" && result.matchId) {
          await enterRematch(result.matchId);
        } else if (result.status === "unavailable") {
          setRematchState("unavailable");
          setRematchProposal(null);
          setNotice("A rematch is unavailable because one of you is already in another match.");
        } else if (result.youRequested || result.opponentRequested) {
          setRematchProposal({
            mode: result.mode ?? liveStateRef.current?.mode ?? mode,
            yourMode: result.yourMode ?? null,
            opponentMode: result.opponentMode ?? null,
            modeMismatch: Boolean(result.modeMismatch),
            youRequested: Boolean(result.youRequested),
            opponentRequested: Boolean(result.opponentRequested),
          });
          setPendingRematchMode(result.opponentMode ?? result.yourMode ?? result.mode ?? mode);
          if (result.opponentRequested && !resultModeEdited) setMode(result.opponentMode ?? result.mode ?? mode);
          setRematchState(result.modeMismatch ? result.youChangedMode ? "waiting" : "opponent" : result.opponentRequested && !result.youRequested ? "opponent" : "waiting");
        } else {
          setRematchProposal(null);
        }
      } catch {
        // The result stays usable if the rematch status request fails.
      } finally {
        busy = false;
      }
    };
    const interval = window.setInterval(() => { void poll(); }, 1600);
    void poll();
    return () => { stopped = true; window.clearInterval(interval); };
  }, [apiBase, deviceId, enterRematch, liveMatchId, mode, resultModeEdited, screen]);

  useEffect(() => {
    if (!apiBase || !deviceId || !country || screen !== "home" || pendingInviteCode || isPairing) return;
    let stopped = false;
    fetch(`${apiBase}/v1/me`, { headers: { "X-Device-ID": deviceId } })
      .then(async (response) => response.ok ? response.json() : null)
      .then(async (profile) => {
        if (stopped || !profile) return;
        if (profile.activeMatchId) {
          setLiveMatchId(profile.activeMatchId);
          liveStateRef.current = null;
          liveResultRef.current = false;
          setRatingChange(null);
          setRoundReview(null);
          setRoundResults([]);
          setScreen("match");
          applyLiveState(await fetchLiveState(profile.activeMatchId));
        } else if (profile.pendingInvite?.code) {
          setFriendCode(profile.pendingInvite.code);
          setFriendInviteLink(`${window.location.origin}/?join=${profile.pendingInvite.code}`);
          if (profile.pendingInvite.mode) setMode(profile.pendingInvite.mode);
          setScreen("queue");
        }
      })
      .catch(() => {});
    return () => { stopped = true; };
  }, [apiBase, applyLiveState, country, deviceId, fetchLiveState, isPairing, pendingInviteCode, screen]);

  const reviewIndex = roundReview?.index;
  useEffect(() => {
    if (reviewIndex === undefined) return;
    const timer = window.setTimeout(() => setRoundReview(null), 5500);
    return () => window.clearTimeout(timer);
  }, [reviewIndex]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2800);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (screen !== "match" || selected !== null) {
      lastTimerCueRef.current = null;
      return;
    }
    if (seconds > 5) {
      lastTimerCueRef.current = null;
      return;
    }
    if ([5, 3, 1].includes(seconds) && lastTimerCueRef.current !== seconds) {
      lastTimerCueRef.current = seconds;
      triggerHaptic(seconds === 1 ? [24, 30, 24] : 12);
    }
  }, [screen, seconds, selected]);

  useEffect(() => {
    if (screen !== "queue" || !queueMode || !apiBase || !deviceId) return;
    let stopped = false;
    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const response = await fetch(`${apiBase}/v1/matches/queue`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
          body: JSON.stringify({ mode: queueMode }),
        });
        if (!response.ok) {
          const error = await response.json().catch(() => ({}));
          if (response.status === 409 && error.error === "invite_exists") throw new Error("friend-invite-active");
          throw new Error("Matchmaking is unavailable.");
        }
        const result = await response.json();
        if (result.status === "matched" && result.matchId && !stopped) {
          setQueueMode(null);
          setLiveMatchId(result.matchId);
          liveStateRef.current = null;
          liveResultRef.current = false;
          setRatingChange(null);
          setRoundReview(null);
          setRoundResults([]);
          setRoundIndex(0);
          setSelected(null);
          answerRef.current = false;
          setScreen("match");
          const snapshot = await fetchLiveState(result.matchId);
          if (!stopped) applyLiveState(snapshot);
        }
      } catch (error) {
        if (!stopped && error instanceof Error && error.message === "friend-invite-active") {
          setQueueMode(null);
          setScreen("home");
          setNotice("Cancel your friend invite before entering public matchmaking.");
        } else if (!stopped) setNotice("The VPS match service is unavailable. Try again shortly.");
      } finally {
        busy = false;
      }
    };
    const interval = window.setInterval(poll, 900);
    void poll();
    return () => { stopped = true; window.clearInterval(interval); };
  }, [apiBase, applyLiveState, country, deviceId, fetchLiveState, queueMode, screen]);

  useEffect(() => {
    if (screen !== "queue" || !friendCode || !apiBase || !deviceId) return;
    let stopped = false;
    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const response = await fetch(`${apiBase}/v1/friends/${friendCode}`, { headers: { "X-Device-ID": deviceId } });
        if (!response.ok) throw new Error("This invite expired. Create a new one.");
        const result = await response.json();
        if (!stopped && result.status === "matched" && result.matchId) {
          setLiveMatchId(result.matchId);
          liveStateRef.current = null;
          liveResultRef.current = false;
          setRatingChange(null);
          setRoundReview(null);
          setRoundResults([]);
          setRoundIndex(0);
          setSelected(null);
          answerRef.current = false;
          setScreen("match");
          const snapshot = await fetchLiveState(result.matchId);
          if (!stopped) applyLiveState(snapshot);
        }
      } catch (error) {
        if (!stopped) {
          setNotice(error instanceof Error ? error.message : "Invite status is unavailable.");
          setFriendCode("");
          setScreen("home");
        }
      } finally {
        busy = false;
      }
    };
    const interval = window.setInterval(() => { void poll(); }, 1200);
    void poll();
    return () => { stopped = true; window.clearInterval(interval); };
  }, [apiBase, applyLiveState, deviceId, fetchLiveState, friendCode, screen]);

  useEffect(() => {
    if (screen !== "match" || !liveMatchId || !apiBase || !deviceId) return;
    let stopped = false;
    let busy = false;
    const refresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const snapshot = await fetchLiveState(liveMatchId);
        if (!stopped) applyLiveState(snapshot);
      } catch {
        if (!stopped) setNotice("Connection to the match service was interrupted. Reconnecting…");
      } finally {
        busy = false;
      }
    };
    const interval = window.setInterval(refresh, 850);
    void refresh();
    return () => { stopped = true; window.clearInterval(interval); };
  }, [apiBase, applyLiveState, deviceId, fetchLiveState, liveMatchId, screen]);

  useEffect(() => {
    if (!liveMatchId || liveState?.roundIndex === undefined) return;
    setSelected(null);
    answerRef.current = false;
  }, [liveMatchId, liveState?.roundIndex]);

  const startMatch = async (nextMode: GameMode = mode) => {
    setCategoryPickerOpen(false);
    trackAnalytics("match_start_clicked", { game_mode: nextMode });
    if (!country) {
      setNotice("Detecting your country. Try again in a moment.");
      return;
    }
    if (!apiBase || !deviceId) {
      setNotice("Live matchmaking is unavailable. Please reload and try again.");
      return;
    }
    setIsPairing(true);
    setNotice("");
    try {
      if (!apiPlayerId) {
        const sessionResponse = await fetch(`${apiBase}/v1/guest/session`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
          body: "{}",
        });
        if (!sessionResponse.ok) throw new Error("VPS guest session is unavailable.");
        const session = await sessionResponse.json();
        setApiPlayerId(session.playerId);
        setApiRatings(session.ratings ?? {});
      }
      const response = await fetch(`${apiBase}/v1/matches/queue`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
        body: JSON.stringify({ mode: nextMode }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.message ?? "VPS match service is unavailable.");
      }
      const result = await response.json();
      if (result.status === "matched" && result.matchId) {
        setQueueMode(null);
        setLiveMatchId(result.matchId);
        liveStateRef.current = null;
        liveResultRef.current = false;
        setRatingChange(null);
        setScore(0);
        setOpponentScore(0);
        setCorrectCount(0);
        setOpponentCorrectCount(0);
        setFriendCode("");
        setRoundIndex(0);
        setSelected(null);
        setIsPairing(false);
        setScreen("match");
        applyLiveState(await fetchLiveState(result.matchId));
      } else {
        trackAnalytics("matchmaking_queued", { game_mode: nextMode });
        setQueueMode(nextMode);
        setIsPairing(false);
        setScreen("queue");
      }
    } catch (error) {
      setIsPairing(false);
      trackAnalytics("matchmaking_failed", { game_mode: nextMode });
      setNotice(error instanceof Error ? error.message : "Could not reach live matchmaking. Please try again.");
    }
  };

  const createFriendInvite = async () => {
    if (!country) return setNotice("Detecting your country. Try again in a moment.");
    if (!apiBase || !deviceId) return setNotice("Live matchmaking is unavailable. Please reload and try again.");
    setIsPairing(true);
    setNotice("");
    try {
      let response: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          response = await fetch(`${apiBase}/v1/friends`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
            body: JSON.stringify({ mode }),
          });
          if (response.status < 500 || attempt === 1) break;
          await response.body?.cancel();
        } catch (error) {
          if (attempt === 1) throw error;
        }
        await new Promise((resolve) => window.setTimeout(resolve, 250));
      }
      if (!response) throw new Error("Could not reach the invite service. Try again shortly.");
      const invite = await response.json();
      if (!response.ok) throw new Error(invite.message ?? "Could not create an invite. Try again shortly.");
      trackAnalytics("friend_invite_created", { game_mode: mode });
      const inviteLink = `${window.location.origin}/?join=${invite.code}`;
      setQueueMode(null);
      setFriendCode(invite.code);
      setFriendInviteLink(inviteLink);
      setRatingChange(null);
      setScreen("queue");
      void navigator.clipboard?.writeText(inviteLink).then(() => setNotice("Invite link copied.")).catch(() => setNotice("Invite created. Use the link below to share it."));
    } catch (error) {
      trackAnalytics("friend_invite_failed", { game_mode: mode });
      setNotice(error instanceof Error ? error.message : "Could not create an invite.");
    } finally {
      setIsPairing(false);
    }
  };

  const copyLink = async (value: string, successMessage: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(successMessage);
    } catch {
      setNotice(value);
    }
  };

  const shareInvite = async () => {
    const text = appendShareUrl("🎬 Join my Cinema League friend match.", friendInviteLink);
    if (navigator.share) {
      try {
        await navigator.share({ text });
        trackAnalytics("friend_invite_shared", { destination: "system_share" });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    await copyLink(text, "Invite copied. Ready to share.");
    trackAnalytics("friend_invite_shared", { destination: "clipboard" });
  };

  const getShareResult = () => ({ country, opponent, countryFlag: countryFlagEmoji(country), opponentFlag: countryFlagEmoji(opponent), score, opponentScore, correctCount, opponentCorrectCount, roundOutcomes: roundResults.map((round) => ({ you: round.you.correct, opponent: round.opponent.correct })) });

  const buildResultMessage = () => {
    const template = makeResultMessage(getShareResult(), shareTemplateIndexRef.current);
    shareTemplateIndexRef.current += 1;
    return template;
  };

  const shareResult = async () => {
    const message = appendShareUrl(buildResultMessage(), `${window.location.origin}${SOCIAL_CARD_SHARE_URL}`);
    if (navigator.share) {
      try {
        await navigator.share({ text: message });
        trackAnalytics("result_shared", { destination: "system_share" });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    await copyLink(message, "Result copied. Ready to share.");
    trackAnalytics("result_shared", { destination: "clipboard" });
  };

  const shareResultToX = () => {
    const message = appendShareUrl(buildResultMessage(), `${window.location.origin}${SOCIAL_CARD_SHARE_URL}`);
    const url = new URL("https://twitter.com/intent/tweet");
    url.searchParams.set("text", message);
    trackAnalytics("result_shared", { destination: "x" });
    window.open(url.toString(), "_blank", "noopener,noreferrer");
  };

  const requestRematch = async () => {
    if (!apiBase || !deviceId || !liveMatchId || rematchBusyRef.current) return;
    trackAnalytics("rematch_requested", { game_mode: resultModeEdited ? mode : pendingRematchMode ?? mode });
    rematchBusyRef.current = true;
    setRematchState("waiting");
    try {
      const response = await fetch(`${apiBase}/v1/matches/${liveMatchId}/rematch`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
        body: JSON.stringify({ mode: resultModeEdited ? mode : rematchState === "opponent" && pendingRematchMode ? pendingRematchMode : mode }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message ?? "Could not request a rematch.");
      if (result.status === "matched" && result.matchId) await enterRematch(result.matchId);
      else if (result.status === "unavailable") {
        setRematchState("unavailable");
        setNotice("A rematch is unavailable because one of you is already in another match.");
      } else {
        const proposal: RematchProposal = {
          mode: result.mode ?? mode,
          yourMode: result.yourMode ?? null,
          opponentMode: result.opponentMode ?? null,
          modeMismatch: Boolean(result.modeMismatch),
          youRequested: Boolean(result.youRequested),
          opponentRequested: Boolean(result.opponentRequested),
        };
        setRematchProposal(proposal);
        setPendingRematchMode(proposal.opponentMode ?? proposal.yourMode ?? proposal.mode);
        if (proposal.modeMismatch && !resultModeEdited) setMode(proposal.mode);
        setRematchState(proposal.modeMismatch ? result.youChangedMode ? "waiting" : "opponent" : proposal.opponentRequested && !proposal.youRequested ? "opponent" : "waiting");
        setResultModeEdited(false);
      }
    } catch (error) {
      setRematchState("idle");
      setNotice(error instanceof Error ? error.message : "Could not request a rematch.");
    } finally {
      rematchBusyRef.current = false;
    }
  };

  const joinFriendInvite = useCallback(async (rawCode = friendJoinCode) => {
    const code = rawCode.toUpperCase().replace(/[^A-F0-9]/g, "").slice(0, 8);
    if (code.length !== 8) return setNotice("Enter the 8-character invite code.");
    if (!country) return setNotice("Detecting your country. Try again in a moment.");
    if (!apiBase || !deviceId) return setNotice("Live matchmaking is unavailable. Please reload and try again.");
    setIsPairing(true);
    setNotice("");
    try {
      const response = await fetch(`${apiBase}/v1/friends/${code}/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Device-ID": deviceId },
        body: "{}",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message ?? "This invite could not be joined.");
      if (result.status !== "matched" || !result.matchId) throw new Error("The invite is being matched. Try joining again in a moment.");
      trackAnalytics("friend_invite_joined", { game_mode: result.mode ?? mode });
      if (result.mode) setMode(result.mode);
      setQueueMode(null);
      setLiveMatchId(result.matchId);
      liveStateRef.current = null;
      liveResultRef.current = false;
      setRatingChange(null);
      setScore(0);
      setOpponentScore(0);
      setCorrectCount(0);
      setOpponentCorrectCount(0);
      setFriendCode("");
      setRoundIndex(0);
      setSelected(null);
      setScreen("match");
      applyLiveState(await fetchLiveState(result.matchId));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not join the invite.");
    } finally {
      setIsPairing(false);
    }
  }, [apiBase, applyLiveState, country, deviceId, fetchLiveState, friendJoinCode, mode]);

  const submitOption = useCallback(async (option: string, optionIndex: number) => {
    if (!liveMatchId || !apiBase || !deviceId) {
      setNotice("This match is not connected to the live service.");
      return;
    }
    if (answerRef.current) return;
    answerRef.current = true;
    setSelected(option);
    try {
      const response = await fetch(`${apiBase}/v1/matches/${liveMatchId}/answers`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Device-ID": deviceId, "Idempotency-Key": window.crypto.randomUUID() },
        body: JSON.stringify({ roundIndex, optionIndex }),
      });
      if (!response.ok) throw new Error("The answer was not accepted. The round may have expired.");
      trackAnalytics("answer_submitted", { game_mode: liveStateRef.current?.mode ?? mode, round_number: roundIndex + 1 });
      applyLiveState(await response.json());
    } catch (error) {
      trackAnalytics("answer_submit_failed", { game_mode: liveStateRef.current?.mode ?? mode, round_number: roundIndex + 1 });
      setSelected(null);
      answerRef.current = false;
      setNotice(error instanceof Error ? error.message : "The answer could not be sent.");
    }
  }, [apiBase, applyLiveState, deviceId, liveMatchId, mode, roundIndex]);

  useEffect(() => {
    if (screen !== "match" || !activeQuestion || selected !== null || liveState?.you?.answered) return;
    const handleAnswerShortcut = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName))) return;
      if (!/^[1-4]$/.test(event.key)) return;
      const optionIndex = Number(event.key) - 1;
      const option = activeQuestion.options[optionIndex];
      if (!option) return;
      event.preventDefault();
      playTap();
      void submitOption(option, optionIndex);
    };
    window.addEventListener("keydown", handleAnswerShortcut);
    return () => window.removeEventListener("keydown", handleAnswerShortcut);
  }, [activeQuestion, liveState?.you?.answered, playTap, screen, selected, submitOption]);

  const cancelQueue = async () => {
    if (apiBase && deviceId && friendCode) {
      await fetch(`${apiBase}/v1/friends/${friendCode}`, { method: "DELETE", headers: { "X-Device-ID": deviceId } }).catch(() => {});
      setFriendCode("");
    } else if (apiBase && deviceId && queueMode) {
      await fetch(`${apiBase}/v1/matches/queue?mode=${queueMode}`, { method: "DELETE", headers: { "X-Device-ID": deviceId } }).catch(() => {});
    }
    setQueueMode(null);
    setScreen("home");
  };

  const replay = async () => {
    if (screen === "queue") await cancelQueue();
    if (screen === "match" && liveMatchId && apiBase && deviceId) {
      await fetch(`${apiBase}/v1/matches/${liveMatchId}/forfeit`, {
        method: "POST",
        headers: { "X-Device-ID": deviceId },
        keepalive: true,
        signal: AbortSignal.timeout(5000),
      }).catch(() => {});
      refreshRatings();
    }
    setScreen("home");
    setCategoryPickerOpen(false);
    setLiveMatchId("");
    setLiveState(null);
    liveStateRef.current = null;
    setSelected(null);
    setRoundReview(null);
    setRoundResults([]);
    setFriendCode("");
    setFriendInviteLink("");
    setQueueMode(null);
    setRatingChange(null);
    setNotice("");
  };

  const changeCategory = async () => {
    setCategoryPickerOpen((open) => !open);
  };

  const chooseResultCategory = (nextMode: GameMode) => {
    setMode(nextMode);
    setResultModeEdited(true);
  };

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("join");
    if (!code) return;
    const inviteCode = code.toUpperCase().replace(/[^A-F0-9]/g, "").slice(0, 8);
    setFriendJoinCode(inviteCode);
    setPendingInviteCode(inviteCode);
    setFriendPanelOpen(true);
    window.history.replaceState({}, "", window.location.pathname);
  }, []);

  useEffect(() => {
    if (!pendingInviteCode || !apiBase || !deviceId || !country || screen !== "home" || isPairing) return;
    setPendingInviteCode("");
    void joinFriendInvite(pendingInviteCode);
  }, [apiBase, country, deviceId, isPairing, joinFriendInvite, pendingInviteCode, screen]);

  const visibleReview = roundReview?.index === roundIndex ? roundReview : null;
  const finishedRounds = liveState?.finishedRounds ?? [];
  const streak = visibleReview ? answerStreak(finishedRounds) : 0;
  // Your score waits for the points that fly to it.
  const yourScoreDelay = visibleReview?.you.correct ? FLIGHT_MS : 0;
  const ratingsBeforeMatch = (apiRatings[liveState?.mode ?? mode]?.recent ?? []).filter((game) => game.matchId !== liveMatchId);
  const ratingHistory = ratingsBeforeMatch.length ? [ratingsBeforeMatch[0].before, ...ratingsBeforeMatch.map((game) => game.after)] : [];
  const musicSwitch = <MusicSwitch playing={musicPlaybackActive} label={musicToggleLabel} disabled={!audioPreferencesLoaded} onToggle={toggleMusic} />;

  return (
    <main className={`app-shell ${screen === "home" ? "home-mode" : ""}`} onPointerDownCapture={(event) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      const control = event.target.closest("button:not(:disabled), a");
      pressedControlRef.current = control;
      if (control && !control.matches("[data-stats-link]")) playTap();
    }} onClickCapture={(event) => {
      if (!(event.target instanceof Element)) return;
      const control = event.target.closest("button, a");
      // Stats links leave this screen, which would cut the tap sound and music off mid-note.
      if (!control || control.matches("[data-stats-link]")) return;
      // A keyboard activation has no press before it.
      if (pressedControlRef.current !== control) playTap();
      pressedControlRef.current = null;
      const music = musicAudioRef.current;
      if (musicEnabled && music && music.paused && !control.matches("[data-audio-toggle='music']")) {
        void music.play().catch(() => {});
      }
    }}>
      <audio ref={musicAudioRef} src="/audio/cinematic-ambient.mp3" loop preload="auto" onPlay={() => setMusicPlaybackActive(true)} onPause={() => setMusicPlaybackActive(false)} aria-hidden="true" tabIndex={-1} />
      <audio ref={confirmSoundRef} src="/audio/confirm-click.wav" preload="auto" aria-hidden="true" tabIndex={-1} />
      <audio ref={correctSoundRef} src="/audio/answer-correct.wav" preload="auto" aria-hidden="true" tabIndex={-1} />
      <audio ref={wrongSoundRef} src="/audio/answer-wrong.wav" preload="auto" aria-hidden="true" tabIndex={-1} />
      <audio ref={matchWinSoundRef} src="/audio/match-win.wav" preload="auto" aria-hidden="true" tabIndex={-1} />
      <header className={`topbar ${screen === "match" ? "match-topbar" : ""}`}>
        <a className="brand" href="#top" onClick={replay} aria-label="Cinema League home">
          <BrandMark />
          <span>Cinema League</span>
        </a>
        {screen === "home" && <>
          <nav className={mobileNavOpen ? "mobile-nav-open" : ""} aria-label="Main navigation">
            <a className="nav-in-menu" href="#device-stats" onClick={() => setMobileNavOpen(false)}>Your stats</a>
            <NavDropdown label="Leaderboard">
              <Link href="/leaderboard" prefetch={false} data-stats-link aria-disabled={statsLinksBlocked || undefined} onClick={openStatsPage}>Players</Link>
              <a href="#table" onClick={() => setMobileNavOpen(false)}>Countries</a>
            </NavDropdown>
          </nav>
          {googleProfile ? (
            <Link className="header-profile-button" href="/account" prefetch={false} data-stats-link aria-label={username ? `Your account, ${username}` : "Your account"} data-tip={username ?? "Your account"} aria-disabled={statsLinksBlocked || undefined} onClick={openStatsPage}>
              <UserCircleIcon className="icon" weight="fill" aria-hidden="true" />
            </Link>
          ) : (
            <button className="header-profile-button" type="button" aria-label="Sign in with Google" title="Google profile" disabled={authBusy || googleAuthStatus !== "available"} onClick={() => void signInWithGoogle()}>
              <UserCircleIcon className="icon" weight="bold" aria-hidden="true" />
              <span>{authBusy ? "Working…" : googleAuthStatus === "checking" ? "Checking…" : googleAuthStatus === "unavailable" ? "Unavailable" : googleAuthStatus === "not-configured" ? "Set up sign-in" : "Sign in"}</span>
            </button>
          )}
          {musicSwitch}
          <button className="nav-menu-button" type="button" aria-label={mobileNavOpen ? "Close navigation" : "Open navigation"} aria-expanded={mobileNavOpen} onClick={() => setMobileNavOpen((open) => !open)}>{mobileNavOpen ? <XIcon className="icon" weight="bold" aria-hidden="true" /> : <ListIcon className="icon" weight="bold" aria-hidden="true" />}</button>
        </>}
        {screen === "match" && <>
          <button className="back-button" type="button" aria-label="Leave match" onClick={replay}><ArrowLeftIcon className="icon" weight="bold" aria-hidden="true" /><span>Leave<span className="back-button-more"> match</span></span></button>
          <VolumeControl volume={volume} onChange={(next) => { changeVolume(next); playAudioClip(confirmSoundRef.current, 0.8); }} onToggleMute={() => changeVolume(volume ? 0 : volumeBeforeMuteRef.current)} />
          {musicSwitch}
        </>}
      </header>

      {screen === "home" && (
        <>
          <section className="home-content" id="top">
            <div className="mode-grid" id="modes">
                {modes.map((item) => (
                  <button className="mode-card" key={item.id} onClick={() => { setMode(item.id); trackAnalytics("mode_selected", { game_mode: item.id, selection_context: "home" }); }} aria-pressed={mode === item.id}>
                  <ModeIcon mode={item.id} />
                  <strong>{item.name}</strong>
                </button>
              ))}
            </div>
            <div className="home-intro">
              <h1>Which country<br />knows cinema best?</h1>
              <p>Five film questions against a rival. Every right answer counts for your country.</p>
              <div className="home-country" role="status" aria-live="polite" aria-label={country ? `Country detected from IP: ${country}` : "Detecting your country from IP"}>
                <CountryFlag country={country} className="country-flag" />
                <span className="home-country-value">{country || "Detecting location…"}</span>
                {country && <span className="home-country-prompt">Detected from IP</span>}
              </div>
              <button className="button home-play" onClick={() => void startMatch()} disabled={isPairing || !country}>
                {isPairing ? <><span className="spinner" /> Finding a rival</> : !country ? "Detecting your country…" : <>Find a live rival <ArrowRightIcon className="icon" weight="bold" aria-hidden="true" /></>}
              </button>
              <button className="button home-friend" aria-expanded={friendPanelOpen} onClick={() => setFriendPanelOpen((open) => !open)}>Challenge a friend</button>
              {friendPanelOpen && <section className="friend-panel" aria-label="Friend match">
                <div><strong>Play someone you know</strong><p>Create a private invite or enter a friend’s 8-character code. Friendly matches do not affect ratings.</p></div>
                <button className="button friend-create" onClick={createFriendInvite} disabled={isPairing || !country}>{isPairing ? "Preparing invite…" : "Create invite link"}</button>
                <div className="friend-join-row"><input aria-label="Invite code" value={friendJoinCode} onChange={(event) => setFriendJoinCode(event.target.value.toUpperCase().replace(/[^A-F0-9]/g, "").slice(0, 8))} placeholder="Friend’s code" maxLength={8} /><button className="button friend-join" onClick={() => void joinFriendInvite()} disabled={isPairing || !country}>Join</button></div>
              </section>}
            </div>

            <section className="device-stats" id="device-stats">
              <div className="device-stats-heading"><h2><Link className="device-stats-link" href={`/player?mode=${mode}`} prefetch={false} data-stats-link aria-disabled={statsLinksBlocked || undefined} onClick={openStatsPage}>Your live stats</Link></h2><StreakChip playerId={apiPlayerId || null} /></div>
              <PlayerStats rating={apiRatings[mode]} />
            </section>
          </section>

          <section className="table-section" id="table">
            <div className="table-layout">
              <div className="table-intro"><h2>Country rankings</h2><p>{apiBase ? `${selectedMode.name} · Ranked by Elo` : "Rankings appear after the first match between countries."}</p></div>
              <CountryRankings own={ownCountryRow} entries={countryLeaderboard} country={country} rowLink={(name) => {
                const code = countryCode(name);
                return code && <Link className="row-link" href={`${countryHref(code)}?mode=${mode}`} prefetch={false} data-stats-link aria-label={`${name} stats`} aria-disabled={statsLinksBlocked || undefined} onClick={openStatsPage} />;
              }} emptyMessage={leaderboardState === "loading" ? "Loading country ratings…" : leaderboardState === "unavailable" ? "Country ratings are unavailable right now." : "Country ratings appear after the first ranked match between different countries."} />
                {ownCountryCode && leaderboardState !== "loading" && !ownCountryListed && !ownCountryRow && <Link className="own-country-link" href={`${countryHref(ownCountryCode)}?mode=${mode}`} prefetch={false} data-stats-link aria-disabled={statsLinksBlocked || undefined} onClick={openStatsPage}><span><CountryFlag country={country} className="leaderboard-country-flag" />Your country: {country}</span></Link>}
            </div>
          </section>

        </>
      )}

      {screen === "queue" && (
        <section className="queue-screen">
          <span className="spinner" />
          <h1>{friendCode ? "Invite a friend." : "Finding a rival."}</h1>
          <div className="queue-details"><span><ModeIcon mode={mode} />{selectedMode.name}</span>{!friendCode && <span><UsersThreeIcon className="icon" weight="fill" aria-hidden="true" />Worldwide matchmaking</span>}</div>
          {friendCode ? <><p>Share this code or link. Your five-round unrated match begins when your friend joins.</p><div className="friend-code-card"><strong>{friendCode}</strong><div className="friend-share-actions"><button className="button button-dark" onClick={() => void copyLink(friendInviteLink, "Invite link copied.")}>Copy link</button><button className="button button-dark friend-share" onClick={() => void shareInvite()}>Share</button></div></div><a className="friend-share-link" href={friendInviteLink}>{friendInviteLink}</a></> : <p>Your five-question match begins as soon as an opponent is available.</p>}
          <button className="cancel-search" onClick={cancelQueue}>Cancel search</button>
        </section>
      )}

      {screen === "match" && activeQuestion && activeFilm && (
        <section className="game-screen">
          <div className="game-scorebar" aria-label={`${country}: ${correctCount} correct, ${score} points. ${opponent}: ${opponentCorrectCount} correct, ${opponentScore} points.`}>
            <span className="score-player"><CountryFlag country={country} className="game-flag" /><strong>You</strong><RoundMarks results={finishedRounds.map((round) => round.you)} current={roundIndex} /></span>
            <ScorePoints score={score} rivalScore={opponentScore} delay={yourScoreDelay} gained={visibleReview && visibleReview.you.correct} numberRef={yourScoreRef} />
            <ScorePoints score={opponentScore} rivalScore={score} delay={visibleReview ? 450 : 0} gained={visibleReview && visibleReview.opponent.correct} />
            <span className="score-player score-them"><RoundMarks results={finishedRounds.map((round) => round.opponent)} current={roundIndex} /><strong>{opponent}</strong><CountryFlag country={opponent} className="game-flag" /></span>
          </div>
          <div className={`game-progress round-timer-track ${seconds <= 5 ? "round-timer-low" : ""}`} role="progressbar" aria-label="Time remaining to answer" aria-valuemin={0} aria-valuemax={ROUND_DURATION_SECONDS} aria-valuenow={seconds} aria-valuetext={`${seconds} seconds remaining`}><span key={roundIndex} style={{ width: `${Math.max(0, Math.min(100, seconds / ROUND_DURATION_SECONDS * 100))}%` }} /></div>
          <div className="game-question">
            <span className="question-category" role="img" aria-label={modes.find((item) => item.id === activeQuestion.mode)?.name} title={modes.find((item) => item.id === activeQuestion.mode)?.name} key={`category-${roundIndex}`}><ModeIcon mode={activeQuestion.mode} /></span>
            <h1>{activeQuestion.prompt}</h1>
            {liveState?.deadlineAt && <PointsLeft deadlineAt={liveState.deadlineAt} stopped={selected !== null || Boolean(liveState.you?.answered) || visibleReview !== null} outcome={visibleReview && (visibleReview.you.correct ? "right" : "wrong")} pointsRef={pointsLeftRef} />}
            {visibleReview?.you.correct && <FlyingPoints key={`points-${roundIndex}`} points={visibleReview.you.points} from={pointsLeftRef} to={yourScoreRef} />}
          </div>
          <div className="question-answer-layout">
            <div className={`frame-stage ${visibleReview ? (visibleReview.you.correct ? "frame-hit" : "frame-miss") : ""}`}>
              <Image src={`https://image.tmdb.org/t/p/w1280${activeFilm.backdropPath}`} alt={`Film backdrop question ${roundIndex + 1}`} fill sizes="(max-width: 760px) 100vw, 65vw" priority unoptimized />
              {streak > 1 && <div className="answer-streak">{streak} in a row</div>}
            </div>
            <div className="answer-panel">
              <div className="answer-grid" aria-label="Answer choices">
                {activeQuestion.options.map((option, index) => {
                  const correctAnswer = visibleReview?.answerIndex === index;
                  const youPicked = visibleReview?.you.optionIndex === index;
                  const opponentPicked = visibleReview?.opponent.optionIndex === index;
                  const wrongAnswer = Boolean(visibleReview && !correctAnswer && (youPicked || opponentPicked));
                  const answerClass = visibleReview ? (correctAnswer ? "answer-correct" : wrongAnswer ? (youPicked ? "answer-wrong" : "answer-opponent-wrong") : "") : selected === option ? "answer-selected" : "";
                  return <button key={`${liveMatchId}-${roundIndex}-${option}-${index}`} className={`answer-option ${answerClass}`} aria-pressed={selected === option} onClick={() => submitOption(option, index)} disabled={selected !== null || Boolean(liveState?.you?.answered)}>
                    <span className="option-letter" aria-hidden="true">{index + 1}</span><span>{option}</span>
                    <span className="answer-player-flags">{correctAnswer && <span className="answer-correct-mark" title="Correct answer"><CheckIcon className="icon" weight="bold" aria-label="Correct answer" /></span>}{youPicked && <span title={`You (${country})`}><CountryFlag country={country} /></span>}{opponentPicked && <span title={`Rival (${opponent})`}><CountryFlag country={opponent} /></span>}</span>
                  </button>;
                })}
              </div>
            </div>
          </div>
        </section>
      )}

      {screen === "result" && (
        <section className="result-screen">
          {score > opponentScore && !liveState?.youForfeited && <Confetti />}
          <h1>{liveState?.forfeited ? (liveState.youForfeited ? <>You left<br />the match.</> : <>Your rival left.<br />You win.</>) : score > opponentScore ? <>A win<br />for your country.</> : score === opponentScore ? <>A draw<br />on the night.</> : <>The rival<br />takes this one.</>}</h1>
          <div className="result-score"><span><CountryFlag country={country} className="result-country-flag" />{country}</span><strong>{score} <i>—</i> {opponentScore}</strong><span><CountryFlag country={opponent} className="result-country-flag" />{opponent}</span></div>
          <p className="result-note">You got {correctCount} of 5 right and scored {score} speed points.{liveState?.forfeited && liveState.rated !== false && liveState.youForfeited ? " Leaving a ranked match counts as a loss." : ""}</p>
          {liveState?.rated !== false && liveState?.ratingReason !== "pair_limit" && ratingChange
            ? <RatingResult change={ratingChange} history={ratingHistory} leftMatch={liveState?.youForfeited === true} />
            : <p className="result-rating-note">{liveState?.rated === false ? "Friendly match · ratings unchanged." : liveState?.ratingReason === "pair_limit" ? "This match was completed while the old repeat-opponent rating limit was active, so ratings did not change." : "Your match rating has been recorded."}</p>}
          {liveState && liveState.rated !== false && !liveState.youForfeited && apiPlayerId && <ResultStreak playerId={apiPlayerId} matchId={liveState.id} />}
          {roundResults.length > 0 && <section className="result-rounds" aria-label="Round-by-round answers"><h2>Round-by-round answers</h2>{roundResults.map((review) => <RoundReviewCard key={review.index} review={review} youCountry={country} opponentCountry={opponent} />)}</section>}
          {(rematchState === "opponent" || rematchState === "waiting") && <p className="rematch-notice" role="status">{rematchProposalText}</p>}
          {categoryPickerOpen && resultModeEdited && <p className="rematch-draft">Selected {selectedMode.name}. Click Rematch to propose this category.</p>}
          <div className="result-actions">
            <button className="button button-dark" onClick={() => void requestRematch()} disabled={(rematchState === "waiting" && !categoryRematchUpdatePending) || rematchState === "unavailable"}>{rematchState === "unavailable" ? "Rematch unavailable" : rematchState === "waiting" && !categoryRematchUpdatePending ? "Waiting for rival…" : rematchState === "opponent" && !categoryRematchUpdatePending ? `Accept ${modes.find((item) => item.id === pendingRematchMode)?.name ?? selectedMode.name} rematch` : categoryRematchUpdatePending ? `Request ${selectedMode.name} rematch` : "Rematch"}</button>
            <button className="button" onClick={() => void startMatch()} disabled={isPairing}>{isPairing ? "Finding a rival…" : "Play another stranger"}</button>
            <button className="button" onClick={() => void changeCategory()} disabled={isPairing}>{categoryPickerOpen ? "Close categories" : "Change category"}</button>
            <button className="button share-ticket" onClick={() => void shareResult()}><ExportIcon className="icon" weight="bold" aria-hidden="true" />Share result</button>
            <button className="button share-ticket" onClick={shareResultToX}><XLogoIcon className="icon" weight="bold" aria-hidden="true" />Share to X</button>
          </div>
            {categoryPickerOpen && <section className="result-category-picker" aria-label="Choose a category for your rematch"><p>Choose a category, then request a rematch in that mode. Your rival must agree to the same category.</p><div className="result-category-grid">{modes.map((item) => <button key={item.id} className="result-category-option" aria-pressed={mode === item.id} onClick={() => { void chooseResultCategory(item.id); trackAnalytics("mode_selected", { game_mode: item.id, selection_context: "rematch" }); }}><ModeIcon mode={item.id} /><strong>{item.name}</strong></button>)}</div></section>}
        </section>
      )}

      {notice && <div className="notice" role="status"><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Dismiss message"><XIcon className="icon" weight="bold" aria-hidden="true" /></button></div>}

      <SiteFooter />
      <TipLayer />
    </main>
  );
}
