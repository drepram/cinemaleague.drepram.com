import https from "node:https";
import { randomUUID } from "node:crypto";

const options = parseArgs(process.argv.slice(2));
if (options.help) {
  console.log(`Usage: pnpm load-test [options]

Runs a read-only, parallel load ramp against Cinema League production.
It requests the homepage, health check, and public leaderboards only; it
does not create guest players, queue matches, answer questions, or change ratings.

Options:
  --target=URL           Origin to test (default: https://cinemaleague.drepram.com)
  --levels=10,25,50,100,200,300,400,500,750,1000  Parallel workers per ramp stage
  --stage-seconds=N      Duration per level (default: 10)
  --interval-ms=N        Minimum pause per worker between requests (default: 500)
  --stats                Also request the public country and player statistics routes.
                         They are limited per IP address (burst 60, then 2/s), so a
                         ramp from one machine sees 429s beyond light load.
  --help                 Show this help

The ramp stops early if a stage sees more than 5% network, 5xx, or rate-limit failures.`);
  process.exit(0);
}

const target = new URL(options.target ?? "https://cinemaleague.drepram.com");
if (target.protocol !== "https:") throw new Error("The production load test requires an HTTPS target.");
const levels = (options.levels ?? "10,25,50,100,200,300,400").split(",").map(Number);
if (!levels.length || levels.some((level) => !Number.isInteger(level) || level < 1 || level > 10000)) {
  throw new Error("Worker levels must be whole numbers from 1 to 10000.");
}
const stageSeconds = positiveInteger(options.stageSeconds ?? "10", "stage-seconds");
const intervalMs = positiveInteger(options.intervalMs ?? "500", "interval-ms");
const routes = [
  { name: "homepage", path: "/" },
  { name: "health", path: "/health" },
  { name: "country-leaderboard", path: "/v1/leaderboard?scope=countries&mode=mixed&limit=10" },
  { name: "player-leaderboard", path: "/v1/leaderboard?scope=players&mode=mixed&limit=10" },
];
if (options.stats) {
  routes.push(
    { name: "country-stats", path: "/v1/countries/FR/stats" },
    { name: "country-matches", path: "/v1/countries/FR/matches?limit=20" },
  );
}
const agent = new https.Agent({ keepAlive: true, maxSockets: 11000, maxFreeSockets: 200 });

function request(path, deviceId) {
  const url = new URL(path, target);
  const startedAt = performance.now();
  return new Promise((resolveRequest) => {
    let settled = false;
    let requestDeadline;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(requestDeadline);
      resolveRequest({ ...result, latencyMs: performance.now() - startedAt });
    };
    const req = https.request(url, {
      method: "GET",
      agent,
      headers: {
        accept: "application/json,text/html;q=0.9,*/*;q=0.8",
        "user-agent": "CinemaLeague-read-only-load-test/1.0",
        "x-device-id": deviceId,
      },
    }, (res) => {
      const status = res.statusCode ?? 0;
      res.resume();
      res.on("end", () => finish({ status, error: null }));
    });
    requestDeadline = setTimeout(() => {
      const error = new Error("request deadline exceeded");
      req.destroy(error);
      finish({ status: 0, error: error.message });
    }, 10000);
    req.on("error", (error) => finish({ status: 0, error: `${error.code ?? "network-error"}: ${error.message || String(error)}` }));
    req.end();
  });
}

function percentile(values, fraction) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
}

async function runStage(workers) {
  const results = [];
  const perRoute = Object.fromEntries(routes.map((route) => [route.name, { requests: 0, statuses: {} }]));
  const endsAt = Date.now() + stageSeconds * 1000;
  const stageStart = Date.now();

  await Promise.all(Array.from({ length: workers }, async (_, workerIndex) => {
    const deviceId = randomUUID();
    let requestNumber = workerIndex % routes.length;
    while (Date.now() < endsAt) {
      const route = routes[requestNumber % routes.length];
      requestNumber += 1;
      const result = await request(route.path, deviceId);
      results.push({ ...result, route: route.name });
      perRoute[route.name].requests += 1;
      const statusKey = result.error || result.status === 0 ? "network-error" : String(result.status);
      perRoute[route.name].statuses[statusKey] = (perRoute[route.name].statuses[statusKey] ?? 0) + 1;
      await new Promise((resolveDelay) => setTimeout(resolveDelay, intervalMs));
    }
  }));

  const elapsedSeconds = Math.max(0.001, (Date.now() - stageStart) / 1000);
  const failures = results.filter((result) => result.error || result.status === 0 || result.status === 429 || result.status >= 500).length;
  const successes = results.filter((result) => result.status >= 200 && result.status < 300).length;
  const latencies = results.filter((result) => !result.error && result.status > 0).map((result) => result.latencyMs);
  const networkErrorTypes = {};
  for (const result of results) {
    if (!result.error) continue;
    const errorType = result.error.split(":", 1)[0];
    networkErrorTypes[errorType] = (networkErrorTypes[errorType] ?? 0) + 1;
  }
  const summary = {
    workers,
    requests: results.length,
    requestsPerSecond: Number((results.length / elapsedSeconds).toFixed(1)),
    successRatePercent: Number((successes / Math.max(1, results.length) * 100).toFixed(2)),
    failures,
    failureRatePercent: Number((failures / Math.max(1, results.length) * 100).toFixed(2)),
    networkErrorTypes,
    latencyMs: {
      p50: Math.round(percentile(latencies, 0.5)),
      p95: Math.round(percentile(latencies, 0.95)),
      p99: Math.round(percentile(latencies, 0.99)),
      max: Math.round(Math.max(0, ...latencies)),
    },
    perRoute,
  };
  return summary;
}

if (options.stats) {
  const board = await fetch(new URL("/v1/leaderboard?scope=players&mode=mixed&limit=1", target), { signal: AbortSignal.timeout(10000) })
    .then((response) => (response.ok ? response.json() : null), () => null);
  const playerId = board?.entries?.[0]?.id;
  if (playerId) {
    routes.push(
      { name: "player-stats", path: `/v1/players/${playerId}/stats` },
      { name: "player-matches", path: `/v1/players/${playerId}/matches?limit=20` },
    );
  } else {
    console.warn("No ranked player found; skipping the player statistics routes.");
  }
}

const baseline = await request("/health", randomUUID());
if (baseline.status !== 200) throw new Error(`Baseline health check failed (${baseline.status || baseline.error}). No load was started.`);
console.log(`Target ${target.origin} is healthy. Starting read-only ramp: ${levels.join(" → ")} workers, ${stageSeconds}s per stage.`);
let lastSummary;
try {
  for (const workers of levels) {
    lastSummary = await runStage(workers);
    console.log(JSON.stringify(lastSummary));
    if (lastSummary.failureRatePercent > 5) {
      console.warn(`Stopping ramp: failure rate crossed 5% at ${workers} workers.`);
      break;
    }
  }
} finally {
  agent.destroy();
}
console.log(`Peak completed stage: ${lastSummary?.workers ?? 0} workers.`);

function positiveInteger(value, flagName) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw new Error(`--${flagName} must be a positive integer.`);
  return number;
}

function parseArgs(args) {
  const parsed = {};
  for (const arg of args) {
    if (arg === "--help") parsed.help = true;
    else if (arg === "--stats") parsed.stats = true;
    else if (arg.startsWith("--target=")) parsed.target = arg.slice("--target=".length);
    else if (arg.startsWith("--levels=")) parsed.levels = arg.slice("--levels=".length);
    else if (arg.startsWith("--stage-seconds=")) parsed.stageSeconds = arg.slice("--stage-seconds=".length);
    else if (arg.startsWith("--interval-ms=")) parsed.intervalMs = arg.slice("--interval-ms=".length);
    else throw new Error(`Unknown option: ${arg}`);
  }
  return parsed;
}
