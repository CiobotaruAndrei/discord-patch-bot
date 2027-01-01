import test, { mock } from "node:test";
import { createMetrics } from "../../app/health/metrics.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import assert from "node:assert/strict";
import { createCronController, computeCronDelay } from "../../app/scheduler/cron.js";
import type { PeriodicCheck } from "../../features/notification-delivery/periodicCheck.js";
import { fakeTimer } from "../fakeTimer.js";
import { entryAt, itemAt } from "../itemAt.js";

function cronCommands(updates: () => Promise<unknown>, discounts: () => Promise<unknown> = async () => undefined) {
  return {
    setGlobalCacheTtl() {},
    periodicChecks: [
      { label: "checkForUpdates", queues: "fills", run: updates },
      { label: "checkForDiscounts", queues: "fills", run: discounts }
    ] satisfies PeriodicCheck[]
  };
}

test("computeCronDelay: fara jitter intoarce exact intervalul", () => {
  assert.equal(computeCronDelay(600_000, 0, () => 0.5), 600_000);
});

test("computeCronDelay: jitterul ramane in [interval-jitter, interval+jitter] cu floor 1000ms", () => {
  assert.equal(computeCronDelay(600_000, 20_000, () => 0), 580_000, "random 0 -> -jitter");
  assert.equal(computeCronDelay(600_000, 20_000, () => 1), 620_000, "random 1 -> +jitter");
  assert.equal(computeCronDelay(600_000, 20_000, () => 0.5), 600_000, "mijloc -> fara offset");
  assert.equal(computeCronDelay(500, 5_000, () => 0), 1000, "delay-ul nu coboara sub 1000ms");
});

test("cron stop clears the scheduled timer handle", () => {
  const handles: unknown[] = [];
  let cleared = 0;

  mock.method(globalThis, "setTimeout", (handler: (...args: unknown[]) => void, timeout?: number, ...args: unknown[]) => {
    const handle = { handler, timeout, args };
    handles.push(handle);
    return fakeTimer();
  });
  mock.method(globalThis, "clearTimeout", (handle?: ReturnType<typeof setTimeout>) => {
    if (handle) cleared += 1;
  });

  try {
    const controller = createCronController({
      mongoose: { connection: { readyState: 1 } },
      performance: { now: () => 0 },
      crypto: { randomBytes: () => ({ toString: () => "abc123" }) },
      logger() {},
      env: { GLOBAL_HEALTH_WINDOW: 3, GLOBAL_HEALTH_MIN_RATIO: 50, CRON_INTERVAL_MS: undefined, CRON_JITTER_MS: 20000, CRON_CHECK_TIME_LIMIT_MS: 0 },
      acquireDbLock: async () => null,
      renewDbLock: async () => true,
      releaseDbLock: async () => undefined,
      commands: cronCommands(async () => undefined),
      adminAlert: async () => undefined,
      client: { isReady: () => true, channels: { fetch: async () => null } },
      games: [],
      config: { games: [], checkIntervalMinutes: 30 },
      metrics: createMetricRecorders(createMetrics()).cron,
      lifecycle: { isShuttingDown: false },
      errorMessage: err => String(err),
      errorDetail: err => String(err),
      requestContext: { run: async (_store, callback) => callback() }
    });

    controller.scheduleNextCron();
    assert.equal(handles.length, 1);

    controller.stop();
    controller.stop();
    assert.equal(cleared, 1);
  } finally {
    mock.restoreAll();
  }
});

test("cron cycle waits for both jobs when one rejects (Promise.allSettled)", async () => {
  mock.method(globalThis, "setTimeout", (_handler: (...args: unknown[]) => void) => {
    return fakeTimer();
  });
  mock.method(globalThis, "clearTimeout", () => undefined);

  try {
    let discountsResolved = false;
    let lockReleasedAt: number | null = null;
    let discountsFinishedAt: number | null = null;
    const adminAlertCalls: Array<{ kind: string; title: string; body: string }> = [];
    const loggedErrors: Array<{ message: string; meta: unknown }> = [];
    const metrics = createMetrics();;

    const controller = createCronController({
      mongoose: { connection: { readyState: 1 } },
      performance: { now: () => Date.now() },
      crypto: { randomBytes: () => ({ toString: () => "deadbe" }) },
      logger(level: string, _logContext: string, message: string, meta?: unknown) {
        if (level === "ERROR") loggedErrors.push({ message, meta });
      },
      env: { GLOBAL_HEALTH_WINDOW: 3, GLOBAL_HEALTH_MIN_RATIO: 50, CRON_INTERVAL_MS: undefined, CRON_JITTER_MS: 20000, CRON_CHECK_TIME_LIMIT_MS: 0 },
      acquireDbLock: async () => "token-abc",
      renewDbLock: async () => true,
      releaseDbLock: async () => { lockReleasedAt = Date.now(); return undefined; },
      commands: cronCommands(async () => { throw new Error("boom-updates"); }, async () => {
          await new Promise(resolve => setImmediate(resolve));
          discountsResolved = true;
          discountsFinishedAt = Date.now();
        }),
      adminAlert: async (kind: string, title: string, body: string) => {
        adminAlertCalls.push({ kind, title, body });
      },
      client: { isReady: () => true, channels: { fetch: async () => null } },
      games: [],
      config: { games: [], checkIntervalMinutes: 30 },
      metrics: createMetricRecorders(metrics).cron,
      lifecycle: { isShuttingDown: false },
      errorMessage: (err: unknown) => err instanceof Error ? err.message : String(err),
      errorDetail: (err: unknown) => err instanceof Error ? err.message : String(err),
      requestContext: { run: async (_store, callback) => callback() }
    });

    await controller.runCronCycle();

    assert.equal(discountsResolved, true, "discounts job must finish before the cycle returns");
    assert.notEqual(lockReleasedAt, null);
    assert.notEqual(discountsFinishedAt, null);
    assert.ok(lockReleasedAt !== null && discountsFinishedAt !== null && lockReleasedAt >= discountsFinishedAt,
      "lock must be released AFTER both jobs finish, not while discounts is still running");
    assert.equal(metrics.cronErrors, 1, "one cycle-level error counted regardless of how many jobs failed");
    assert.equal(metrics.cronAborted, 0);
    assert.equal(adminAlertCalls.length, 1, "single combined admin alert");
    assert.match(itemAt(adminAlertCalls, 0).body, /checkForUpdates: boom-updates/);
    assert.ok(loggedErrors.some(e => /checkForUpdates/.test(e.message)));
  } finally {
    mock.restoreAll();
  }
});

test("cron heartbeat tolerates one transient renew throw but aborts on the second", async () => {
  const scheduledHandlers: Array<() => unknown> = [];

  mock.method(globalThis, "setTimeout", (handler: () => unknown) => {
    scheduledHandlers.push(handler);
    return fakeTimer();
  });
  mock.method(globalThis, "clearTimeout", () => undefined);

  try {
    let renewCallCount = 0;
    const metrics = createMetrics();;

    const controller = createCronController({
      mongoose: { connection: { readyState: 1 } },
      performance: { now: () => Date.now() },
      crypto: { randomBytes: () => ({ toString: () => "ff00aa" }) },
      logger() {},
      env: { GLOBAL_HEALTH_WINDOW: 3, GLOBAL_HEALTH_MIN_RATIO: 50, CRON_INTERVAL_MS: undefined, CRON_JITTER_MS: 20000, CRON_CHECK_TIME_LIMIT_MS: 0 },
      acquireDbLock: async () => "tok-heartbeat",
      renewDbLock: async () => {
        renewCallCount++;
        throw new Error("mongo blip");
      },
      releaseDbLock: async () => undefined,
      commands: cronCommands(async () => {

          for (let i = 0; i < 50 && renewCallCount < 2; i++) {
            await new Promise(resolve => setImmediate(resolve));
            const next = scheduledHandlers.shift();
            if (next) await next();
          }
        }),
      adminAlert: async () => undefined,
      client: { isReady: () => true, channels: { fetch: async () => null } },
      games: [],
      config: { games: [], checkIntervalMinutes: 30 },
      metrics: createMetricRecorders(metrics).cron,
      lifecycle: { isShuttingDown: false },
      errorMessage: (err: unknown) => err instanceof Error ? err.message : String(err),
      errorDetail: (err: unknown) => err instanceof Error ? err.message : String(err),
      requestContext: { run: async (_store, callback) => callback() }
    });

    await controller.runCronCycle();

    assert.equal(renewCallCount, 2,
      `heartbeat must tolerate the first throw and only abort on the second (got ${renewCallCount} attempts)`);
    assert.equal(metrics.cronAborted, 1,
      "the cycle must finish in the aborted bucket once consecutive heartbeat failures fire abort()");
    assert.equal(metrics.cronErrors, 0,
      "transient heartbeat failures must not be counted as cycle-level errors");
  } finally {
    mock.restoreAll();
  }
});

test("cron heartbeat aborts immediately when renew returns false (lock genuinely lost)", async () => {
  const scheduledHandlers: Array<() => unknown> = [];

  mock.method(globalThis, "setTimeout", (handler: () => unknown) => {
    scheduledHandlers.push(handler);
    return fakeTimer();
  });
  mock.method(globalThis, "clearTimeout", () => undefined);

  try {
    let renewCallCount = 0;
    const metrics = createMetrics();;

    const controller = createCronController({
      mongoose: { connection: { readyState: 1 } },
      performance: { now: () => Date.now() },
      crypto: { randomBytes: () => ({ toString: () => "ff00bb" }) },
      logger() {},
      env: { GLOBAL_HEALTH_WINDOW: 3, GLOBAL_HEALTH_MIN_RATIO: 50, CRON_INTERVAL_MS: undefined, CRON_JITTER_MS: 20000, CRON_CHECK_TIME_LIMIT_MS: 0 },
      acquireDbLock: async () => "tok-lost",
      renewDbLock: async () => {
        renewCallCount++;
        return false;
      },
      releaseDbLock: async () => undefined,
      commands: cronCommands(async () => {
          for (let i = 0; i < 50 && renewCallCount < 1; i++) {
            await new Promise(resolve => setImmediate(resolve));
            const next = scheduledHandlers.shift();
            if (next) await next();
          }
        }),
      adminAlert: async () => undefined,
      client: { isReady: () => true, channels: { fetch: async () => null } },
      games: [],
      config: { games: [], checkIntervalMinutes: 30 },
      metrics: createMetricRecorders(metrics).cron,
      lifecycle: { isShuttingDown: false },
      errorMessage: (err: unknown) => err instanceof Error ? err.message : String(err),
      errorDetail: (err: unknown) => err instanceof Error ? err.message : String(err),
      requestContext: { run: async (_store, callback) => callback() }
    });

    await controller.runCronCycle();

    assert.equal(renewCallCount, 1,
      "heartbeat must abort after a single `false` return (lock lost)");
    assert.equal(metrics.cronAborted, 1);
  } finally {
    mock.restoreAll();
  }
});

test("heartbeat tick care se reia in fereastra de release NU mai renew-uie lock-ul", async () => {
  const scheduledHandlers: Array<() => unknown> = [];
  mock.method(globalThis, "setTimeout", (handler: () => unknown) => {
    scheduledHandlers.push(handler);
    return fakeTimer();
  });
  mock.method(globalThis, "clearTimeout", () => undefined);

  try {
    let renewTotal = 0;
    const metrics = createMetrics();;

    const controller = createCronController({
      mongoose: { connection: { readyState: 1 } },
      performance: { now: () => Date.now() },
      crypto: { randomBytes: () => ({ toString: () => "ff00aa" }) },
      logger() {},
      env: { GLOBAL_HEALTH_WINDOW: 3, GLOBAL_HEALTH_MIN_RATIO: 50, CRON_INTERVAL_MS: undefined, CRON_JITTER_MS: 20000, CRON_CHECK_TIME_LIMIT_MS: 0 },
      acquireDbLock: async () => "tok-release-race",
      renewDbLock: async () => { renewTotal++; return true; },
      releaseDbLock: async () => {

        const pendingTick = scheduledHandlers.shift();
        if (pendingTick) await pendingTick();
        return undefined;
      },
      commands: cronCommands(async () => undefined),
      adminAlert: async () => undefined,
      client: { isReady: () => true, channels: { fetch: async () => null } },
      games: [],
      config: { games: [], checkIntervalMinutes: 30 },
      metrics: createMetricRecorders(metrics).cron,
      lifecycle: { isShuttingDown: false },
      errorMessage: (err: unknown) => err instanceof Error ? err.message : String(err),
      errorDetail: (err: unknown) => err instanceof Error ? err.message : String(err),
      requestContext: { run: async (_store, callback) => callback() }
    });

    await controller.runCronCycle();

    assert.equal(renewTotal, 0,
      `heartbeat-ul reluat in fereastra de release NU trebuie sa renew-uie (token deja null); got ${renewTotal}`);
  } finally {
    mock.restoreAll();
  }
});

test("cron stop() anuleaza si asteapta ciclul in curs, inclusiv eliberarea lock-ului", async () => {
  let finishUpdates: () => void = () => undefined;
  let released = 0;
  let abortSeen = false;
  const lifecycle = { isShuttingDown: false };
  const controller = createCronController({
    mongoose: { connection: { readyState: 1 } },
    performance: { now: () => 0 },
    crypto: { randomBytes: () => ({ toString: () => "abc123" }) },
    logger() {},
    env: { GLOBAL_HEALTH_WINDOW: 5, GLOBAL_HEALTH_MIN_RATIO: 50, CRON_INTERVAL_MS: undefined, CRON_JITTER_MS: 0, CRON_CHECK_TIME_LIMIT_MS: 0 },
    acquireDbLock: async () => "tok-stop",
    renewDbLock: async () => true,
    releaseDbLock: async () => { released++; },
    commands: {
      setGlobalCacheTtl() {},
      periodicChecks: [{ label: "checkForUpdates", queues: "fills", run: cycle => new Promise<void>(resolve => { finishUpdates = () => { abortSeen = cycle.shouldAbort(); resolve(); }; }) }]
    },
    adminAlert: async () => undefined,
    client: { isReady: () => true, channels: { fetch: async () => null } },
    games: [],
    config: { games: [], checkIntervalMinutes: 30 },
    metrics: createMetricRecorders(createMetrics()).cron,
    lifecycle,
    errorMessage: (err: unknown) => String(err),
    errorDetail: (err: unknown) => String(err),
    requestContext: { run: async (_store, callback) => callback() }
  });

  const cycle = controller.runCronCycle();
  await new Promise(resolve => setImmediate(resolve));
  lifecycle.isShuttingDown = true;

  let stopped = false;
  const stopping = Promise.resolve(controller.stop()).then(() => { stopped = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stopped, false, "stop() nu raporteaza oprirea cat timp ciclul ruleaza");

  finishUpdates();
  await stopping;
  await cycle;
  assert.equal(released, 1, "ciclul si-a eliberat lock-ul inainte ca stop() sa se rezolve");
  assert.equal(abortSeen, true);
});

function controllerWith(checks: PeriodicCheck[], options: { lockFails?: boolean; timeLimitMs?: number; intervalMs?: number; shared?: Map<string, string> } = {}) {
  const locks = options.shared ?? new Map<string, string>();
  const alerts: Array<{ kind: string; subject?: string | undefined }> = [];
  const signals = new Map<string, AbortSignal | undefined>();
  const metrics = createMetrics();
  const controller = createCronController({
    mongoose: { connection: { readyState: 1 } },
    performance: { now: () => Date.now() },
    crypto: { randomBytes: () => ({ toString: () => "abc123" }) },
    logger() {},
    env: { GLOBAL_HEALTH_WINDOW: 2, GLOBAL_HEALTH_MIN_RATIO: 50, CRON_INTERVAL_MS: options.intervalMs, CRON_JITTER_MS: 0, CRON_CHECK_TIME_LIMIT_MS: options.timeLimitMs ?? 0 },
    acquireDbLock: async name => { if (options.lockFails) throw new Error("baza de date a cazut"); if (locks.has(name)) return null; locks.set(name, name); return name; },
    renewDbLock: async () => true,
    releaseDbLock: async name => { locks.delete(name); },
    commands: { setGlobalCacheTtl() {}, periodicChecks: checks },
    adminAlert: async (kind, _title, _body, _guildId, subject) => { alerts.push({ kind, subject }); },
    client: { isReady: () => true, channels: { fetch: async () => null } },
    games: [],
    config: { games: [], checkIntervalMinutes: 30 },
    metrics: createMetricRecorders(metrics).cron,
    lifecycle: { isShuttingDown: false },
    errorMessage: String,
    errorDetail: String,
    requestContext: { run: async (store, callback) => { signals.set(itemAt(store.requestId.split("-"), 1), store.abortSignal); return callback(); } }
  });
  return { controller, locks, alerts, metrics, signals };
}

const settle = async (): Promise<void> => { for (let step = 0; step < 30; step++) await Promise.resolve(); };

test("o verificare blocata nu le tine pe celelalte pe loc: fiecare are programul si blocarea ei", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const runs: string[] = [];
  let release = (): void => undefined;
  const { controller, locks } = controllerWith([
    { label: "youtube", run: () => { runs.push("youtube"); return new Promise<void>(resolve => { release = resolve; }); } },
    { label: "dlc", minIntervalMs: 60 * 60_000, run: async () => { runs.push("dlc"); } },
    { label: "jucatori", run: async () => { runs.push("jucatori"); } }
  ]);
  controller.scheduleNextCron();
  for (let step = 0; step < 4; step++) {
    t.mock.timers.tick(30 * 60_000);
    await settle();
  }
  assert.deepEqual(runs.filter(name => name === "youtube").length, 1, "nu porneste a doua oara peste rularea neterminata");
  assert.equal(runs.filter(name => name === "jucatori").length, 4);
  assert.equal(runs.filter(name => name === "dlc").length, 2, "intervalul propriu este mai mare decat cel comun");
  assert.deepEqual([...locks.keys()], ["cron_youtube"]);
  release();
  await controller.stop();
  assert.equal(locks.size, 0);
});

test("limita de timp opreste doar verificarea care o depaseste si anunta care este", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let stopped = false;
  let othersStopped = true;
  const waitUntil = (done: () => boolean) => async (): Promise<void> => { while (!done()) await new Promise(resolve => setImmediate(resolve)); };
  const { controller, alerts, metrics, signals } = controllerWith([
    { label: "updates", queues: "fills", run: async cycle => { await waitUntil(cycle.shouldAbort)(); stopped = true; } },
    { label: "digest", queues: "reads", run: async cycle => { othersStopped = cycle.shouldAbort(); } }
  ], { timeLimitMs: 1000 });
  const running = controller.runCronCycle();
  await settle();
  t.mock.timers.tick(1000);
  await running;
  assert.equal(stopped, true);
  assert.equal(signals.get("updates")?.aborted, true, "cererile HTTP ale verificarii sunt anulate si ele");
  assert.equal(signals.get("digest")?.aborted, false);
  assert.equal(othersStopped, false, "rezumatul are limita lui, pornita cand incepe el");
  assert.deepEqual(alerts, [{ kind: "cron:timeout", subject: "updates" }]);
  assert.equal(metrics.cronAborted, 1);
  await controller.stop();
});

test("esecurile unei verificari ii amana doar ei rularea", async () => {
  let failing = 0;
  let healthy = 0;
  const { controller, alerts } = controllerWith([
    { label: "youtube", run: async () => { failing++; throw new Error("sursa cazuta"); } },
    { label: "dlc", run: async () => { healthy++; } }
  ]);
  for (let run = 0; run < 3; run++) await controller.runCronCycle();
  assert.equal(failing, 2, "a treia rulare este sarita pentru backoff");
  assert.equal(healthy, 3);
  assert.deepEqual(alerts, [{ kind: "cron:fatal", subject: "youtube" }, { kind: "cron:fatal", subject: "youtube" }]);
  const health = controller.getHealthSnapshot();
  assert.equal(entryAt(health.checks, "youtube").successRatio, 0);
  assert.equal(entryAt(health.checks, "dlc").successRatio, 100);
  assert.equal(health.successRatio, 50);
  await controller.stop();
});

test("doua instante nu ruleaza aceeasi verificare in acelasi timp, dar isi pot imparti verificarile", async () => {
  const shared = new Map([["cron_dlc", "alta instanta"]]);
  const runs: string[] = [];
  const { controller, metrics } = controllerWith([
    { label: "dlc", run: async () => { runs.push("dlc"); } },
    { label: "youtube", run: async () => { runs.push("youtube"); } }
  ], { shared });
  await controller.runCronCycle();
  assert.deepEqual(runs, ["youtube"]);
  assert.equal(metrics.cronSkippedDueToLock, 1);
  await controller.stop();
});

test("o baza de date care nu raspunde la blocare amana verificarea, fara sa opreasca programul", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let runs = 0;
  const options = { lockFails: true };
  const { controller, alerts, metrics } = controllerWith([{ label: "dlc", run: async () => { runs++; } }], options);
  await controller.runCronCycle();
  assert.equal(runs, 0);
  assert.equal(metrics.cronErrors, 1);
  assert.deepEqual(alerts, [{ kind: "cron:lock", subject: undefined }]);
  assert.equal(entryAt(controller.getHealthSnapshot().checks, "dlc").successRatio, 0);
  options.lockFails = false;
  t.mock.timers.tick(30 * 60_000);
  await settle();
  assert.equal(runs, 1);
  await controller.stop();
});
