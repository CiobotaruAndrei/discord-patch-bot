import { createMetrics } from "../../app/health/metrics.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import { createSchedulers } from "../../app/appRuntime.js";
import { moduleContext } from "../moduleContextStub.js";
import test from "node:test";
import { stubRuntimePorts } from "../app/runtimePortStubs.js";
import assert from "node:assert/strict";
import { createOutboxWorker } from "../../app/scheduler/outboxWorker.js";

import attachSystemState from "../../infra/mongo/systemState.js";
import { valueAt } from "../recordedValuePath.js";

function makeSystemModel() {
  let doc: { _id: string; outboxPaused?: boolean } | null = null;
  return {
    findById(id: string) {
      return { lean: async () => (doc && doc._id === id ? { ...doc } : null) };
    },
    findOneAndUpdate() {
      return { lean: async () => { throw new Error("executionTimes nu face parte din fluxul de pauza"); } };
    },
    async findByIdAndUpdate(id: string, update: Record<string, unknown>) {
      const current = doc ?? { _id: id };
      const paused = valueAt(update, "$set", "outboxPaused");
      doc = typeof paused === "boolean" ? { ...current, outboxPaused: paused } : current;
      return { ...doc };
    }
  };
}

function realState() {
  const { getOutboxPaused, setOutboxPaused } = attachSystemState.buildFrom({ SystemModel: makeSystemModel() });
  return { getOutboxPaused, setOutboxPaused };
}

function zeroMetrics() {
  return createMetrics();
}

test("P2.3: flux pause/resume end-to-end — starea persistata controleaza drenarea worker-ului real", async () => {
  const { getOutboxPaused, setOutboxPaused } = realState();
  let drainCalls = 0;
  const worker = createOutboxWorker({
    mongoose: { connection: { readyState: 1 } },
    client: { isReady: () => true, user: { id: "bot-1" }, channels: { fetch: async () => null } },
    logger: () => undefined,
    env: { NOTIFICATION_OUTBOX_DRAIN_INTERVAL_MS: 15_000, NOTIFICATION_OUTBOX_LOCK_TTL_MS: undefined },
    acquireDbLock: async () => "lock-token",
    renewDbLock: async () => true,
    releaseDbLock: async () => undefined,
    drainOutbox: async () => { drainCalls++; return { sent: 0, retried: 0, deadLettered: 0, queued: 0 }; },
    lifecycle: { isShuttingDown: false },
    metrics: createMetricRecorders(zeroMetrics()).outbox,
    adminAlert: async () => undefined,
    isPaused: () => getOutboxPaused(),
    errorMessage: (e: unknown) => String(e),
    drainLimit: 50, perJobBudgetMs: 7000
  });

  try {
    assert.equal(await getOutboxPaused(), false, "implicit nu e pe pauza");
    await worker.drainTick();
    assert.equal(drainCalls, 1, "nu pe pauza -> worker-ul drenza");

    await setOutboxPaused(true);
    assert.equal(await getOutboxPaused(), true, "/outbox pause -> stare persistata true");
    await worker.drainTick();
    assert.equal(drainCalls, 1, "pe pauza -> worker-ul NU mai drenza (drainCalls neschimbat)");

    await setOutboxPaused(false);
    assert.equal(await getOutboxPaused(), false, "/outbox resume -> stare persistata false");
    await worker.drainTick();
    assert.equal(drainCalls, 2, "dupa resume -> worker-ul drenza din nou");
  } finally {
    worker.stop();
  }
});

test("P2.3: NOTIFICATION_OUTBOX_ENABLED=true -> scheduler activeaza worker-ul si cableaza isPaused la starea reala", async () => {
  const { getOutboxPaused, setOutboxPaused } = realState();
  let capturedIsPaused: () => Promise<boolean> = async () => { throw new Error("isPaused nu a fost cablat in worker"); };
  let isPausedWired = false;
  const deps = {
    ports: stubRuntimePorts(),
    mongoose: {}, performance: { now: () => 0 }, crypto: {},
    createCronController: () => ({ scheduleNextCron() { }, runCronCycle: async () => { }, stop() { }, getHealthSnapshot() { return {}; } }),
    createOutboxWorker: (opts: { isPaused: () => Promise<boolean> }) => { capturedIsPaused = opts.isPaused; isPausedWired = true; return { start() { }, stop() { } }; },
    createHousekeeping: () => ({ start() { }, stop: async () => { } }),
    scrapers: { cleanEnrichedCache() { }, getEnrichedCacheSize: () => 0 },
    errorMessage: (e: unknown) => String(e), errorDetail: (e: unknown) => String(e),
    commands: { drainOutbox: async () => ({}) },
    mongo: {
      logger: () => { }, env: { PORT: 3000, NOTIFICATION_OUTBOX_ENABLED: true },
      acquireDbLock: async () => "token", renewDbLock: async () => true, releaseDbLock: async () => { },
      adminAlert: async () => { }, requestContext: {}, getOutboxPaused, cleanGuildCache() { }
    }
  };
  const services = { client: {}, metrics: createMetrics(), recorders: createMetricRecorders(createMetrics()), lifecycle: { isShuttingDown: false }, config: {}, games: [], rateLimiter: { check: () => true, prune() { }, size: 0, retryAfterSeconds: 1 } };

  const schedulers = createSchedulers(moduleContext<Parameters<typeof createSchedulers>[0]>(deps), moduleContext<Parameters<typeof createSchedulers>[1]>(services));
  assert.equal(schedulers.outboxEnabled, true, "flag-ul (injectat in env) activeaza outbox-ul");
  assert.equal(isPausedWired, true, "isPaused cablat in worker");
  assert.equal(await capturedIsPaused(), false, "initial nu e pe pauza");
  await setOutboxPaused(true);
  assert.equal(await capturedIsPaused(), true, "isPaused reflecta /outbox pause prin getOutboxPaused-ul real");
});
