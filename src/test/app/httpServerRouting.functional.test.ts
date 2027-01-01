import { jsonRecord } from "../../shared/unknownValues.js";
import test from "node:test";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import { createHttpServer } from "../../app/health/httpServer.js";
import type { CreateHttpServerDeps } from "../../app/health/httpServer.js";

type HttpServerEnvKeys = keyof CreateHttpServerDeps["env"];
const httpServerEnvStaysNarrow: [HttpServerEnvKeys] extends ["METRICS_PUBLIC" | "METRICS_TOKEN" | "isProd"] ? true : never = true;

test("contract compile-time: httpServer primeste doar campurile env de metrics-auth (Pick), nu tot RuntimeEnv (review nou, Medium #10)", () => {
  assert.equal(httpServerEnvStaysNarrow, true, "env-ul serverului HTTP e ingustat la METRICS_PUBLIC/METRICS_TOKEN/isProd; daca cineva il re-largeste la RuntimeEnv, asertarea de tip de mai sus pica la compilare");
});
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { CommandCacheSizes } from "../../features/command-cache/commandCacheTypes.js";
import { requiredText } from "../requiredValues.js";

interface ResponseSnapshot { status: number; body: string }

async function fetchPath(port: number, path: string, extraHeaders: Record<string, string> = {}): Promise<ResponseSnapshot> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({
      host: "127.0.0.1", port, method: "GET", path, headers: extraHeaders
    }, res => {
      let body = "";
      res.on("data", (chunk: unknown) => { body += requiredText(chunk); });
      res.on("end", () => resolve({ status: res.statusCode || 0, body }));
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

function startServer(
  envOverrides: Partial<RuntimeEnv> = {},
  commandsOverride?: { getCacheSizes: () => CommandCacheSizes }
) {
  const logs: Array<{ level: string; context: string; message: string; meta?: unknown }> = [];
  const metrics = {
    startedAt: Date.now(), fetchSuccess: 1, fetchFail: 0, httpRetries: 0,
    rateLimitHits: 0, cronRuns: 0, cronErrors: 0, cronSkippedDueToLock: 0,
    cronAborted: 0, cronSkippedDueToHealth: 0, httpRateLimitDrops: 0, httpHandlerErrors: 0,
    outboxSent: 0, outboxRetried: 0, outboxDeadLettered: 0, outboxExpired: 0, outboxDrains: 0, outboxQueueDepth: 0,
    outboxDeliveryMsTotal: 0, outboxOldestJobAgeSeconds: 0, outboxFutureScheduledJobs: 0, outboxLockAcquireFailures: 0,
    outboxRecoveryDuplicates: 0, outboxRecoveryFetches: 0, outboxRecoveryFailures: 0, outboxRecoveryMarkerMissing: 0, outboxMarkSentFailures: 0, outboxDeleteFailures: 0, outboxDeadLetterWriteFailures: 0, outboxLastDrainAt: 0,
    redisConnectSuccess: 0, redisConnectFailure: 0, redisCacheHit: 0, redisCacheMiss: 0, redisErrors: 0, guildSettingsListenerFailures: 0,
    uninspectableFormats: {}, analysisBlindSpots: {}, commandRuns: {}, commandErrors: {}, commandDurationMsTotal: {}, commandDurations: {}, jobDurations: {}, mongoDurations: {}, sourceRequestDurations: {}
  };
  const deps = {
    mongoose: { connection: { readyState: 1 } },
    crypto: { timingSafeEqual: () => true },
    env: { METRICS_PUBLIC: true, METRICS_TOKEN: "", isProd: false, ...envOverrides },
    client: { isReady: () => true },
    metrics,
    logger: (level: string, context: string, message: string, meta?: unknown) => { logs.push({ level, context, message, meta }); },
    commands: commandsOverride ?? {
      getCacheSizes: () => ({ single: 0, dlc: 0, updatesValid: true, dealsCurrenciesValid: 0, userCooldowns: 0 })
    },
    getGuildCacheSize: () => 0,
    scrapers: { getEnrichedCacheSize: () => 0 },
    activeLocks: { size: 0 },
    recorders: createMetricRecorders(metrics).httpServer,
    rateLimiter: { check: () => true, retryAfterSeconds: 1, size: 0, prune: () => undefined },
    cronController: null
  };
  const server = createHttpServer(deps);
  return new Promise<{ server: typeof server; port: number; close: () => Promise<void>; metrics: typeof metrics; logs: typeof logs }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        server,
        port,
        metrics,
        logs,
        close: () => new Promise(r => server.close(() => r()))
      });
    });
  });
}

test("/metrics in productie ignora METRICS_PUBLIC=true - fara token raspunde 401 (review #3)", async () => {
  const { port, close } = await startServer({ isProd: true, METRICS_PUBLIC: true, METRICS_TOKEN: "" });
  try {
    const res = await fetchPath(port, "/metrics");
    assert.equal(res.status, 401, "in productie /metrics cere token chiar daca METRICS_PUBLIC=true (opt-in-ul public ramane doar pentru dev/local)");
  } finally { await close(); }
});

test("/metrics in productie cu METRICS_TOKEN valid raspunde 200", async () => {
  const { port, close } = await startServer({ isProd: true, METRICS_PUBLIC: true, METRICS_TOKEN: "token-de-test-1234" });
  try {
    const res = await fetchPath(port, "/metrics", { Authorization: "Bearer token-de-test-1234" });
    assert.equal(res.status, 200);
    assert.match(res.body, /bot_uptime_seconds/);
  } finally { await close(); }
});

test("/metrics with no query string returns 200", async () => {
  const { port, close } = await startServer();
  try {
    const res = await fetchPath(port, "/metrics");
    assert.equal(res.status, 200);
    assert.match(res.body, /bot_uptime_seconds/);
    assert.match(res.body, /bot_native_fallback_total\{fn="inspectMagic"\}/, "native fallback este expus per-functie (label fn), nu doar agregat");
    assert.match(res.body, /bot_native_fallback_total\{fn="extractAndRankListingCandidates"\}/, "fiecare functie inca native-primary are propria serie");
  } finally { await close(); }
});

test("/metrics expune seriile per comanda cand exista interactiuni inregistrate (R9 #6)", async () => {
  const { port, close, metrics } = await startServer();
  try {
    metrics.commandRuns = { ping: 3 };
    metrics.commandDurationMsTotal = { ping: 42 };
    metrics.commandErrors = { backup: 1 };
    const res = await fetchPath(port, "/metrics");
    assert.equal(res.status, 200);
    assert.match(res.body, /bot_commands_total\{command="ping"\} 3/);
    assert.match(res.body, /bot_command_duration_ms_total\{command="ping"\} 42/);
    assert.match(res.body, /bot_command_errors_total\{command="backup"\} 1/);
    assert.match(res.body, /bot_commands_total\{command="backup"\} 0/, "o comanda cu erori dar fara runs apare cu 0, nu dispare din serie");
  } finally { await close(); }
});

test("/metrics?probe=1 still matches the metrics route", async () => {
  const { port, close } = await startServer();
  try {
    const res = await fetchPath(port, "/metrics?probe=1&source=prometheus");
    assert.equal(res.status, 200, "metrics cu query string trebuie sa serveasca 200 nu 404");
    assert.match(res.body, /bot_uptime_seconds/);
  } finally { await close(); }
});

test("handler care arunca in render: raspunde 500, incrementeaza bot_http_handler_errors si logheaza ERROR (nu inghite, review #3)", async () => {
  const { port, close, metrics, logs } = await startServer({}, {
    getCacheSizes: () => { throw new Error("cache render boom"); }
  });
  try {
    const res = await fetchPath(port, "/metrics");
    assert.equal(res.status, 500, "exceptia din render-ul /metrics da 500");
    assert.equal(metrics.httpHandlerErrors, 1, "bot_http_handler_errors creste, nu mai e o eroare invizibila");
    const errLog = logs.find(l => l.level === "ERROR" && l.context === "HTTP");
    assert.ok(errLog, "eroarea e logata cu logger-ul injectat");
    assert.match(errLog.message, /\/metrics/, "mesajul de log indica ruta care a aruncat");
    assert.match(requiredText(errLog.meta), /cache render boom/, "cauza erorii ajunge in meta-ul log-ului");
  } finally { await close(); }
});

test("/health with no query string returns 200 OK JSON", async () => {
  const { port, close } = await startServer();
  try {
    const res = await fetchPath(port, "/health");
    assert.equal(res.status, 200);
    const parsed = jsonRecord(res.body);
    assert.equal(parsed.status, "ok");
    assert.equal(parsed.mongo, 1);
    assert.equal(parsed.discord, "ready");
  } finally { await close(); }
});

test("/health?source=k8s and /healthz?probe=true also match", async () => {
  const { port, close } = await startServer();
  try {
    const a = await fetchPath(port, "/health?source=k8s");
    assert.equal(a.status, 200, "/health cu query string trebuie sa raspunda OK");
    const aBody = jsonRecord(a.body);
    assert.equal(aBody.status, "ok");

    const b = await fetchPath(port, "/healthz?probe=true&token=xyz");
    assert.equal(b.status, 200, "/healthz cu query string trebuie sa raspunda OK");
  } finally { await close(); }
});

test("unknown path returns 404 even with query string", async () => {
  const { port, close } = await startServer();
  try {
    const res = await fetchPath(port, "/admin?token=hax");
    assert.equal(res.status, 404);
    assert.match(res.body, /Not Found/);
  } finally { await close(); }
});

test("malformed URL returns 404 (no crash)", async () => {

  const { port, close } = await startServer();
  try {
    const res = await fetchPath(port, "/%E0%A4%A");

    assert.ok(res.status >= 400 && res.status < 500, `expected 4xx, got ${res.status}`);
  } finally { await close(); }
});
