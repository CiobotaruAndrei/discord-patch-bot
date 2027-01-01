import { createIngressActivityTracker } from "../../app/lifecycle/ingressActivityTracker.js";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { fakeTimer, makeFakeTimer } from "../fakeTimer.js";
import { createShutdownController } from "../../app/lifecycle/shutdown.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { requiredText } from "../requiredValues.js";

function makeBaseDeps() {
  const order: string[] = [];
  return {
    order,
    deps: {
      lifecycle: { isShuttingDown: false },
      logger: (() => undefined) as LoggerFunction,
      env: { SHUTDOWN_DRAIN_MS: 0 },
      client: { destroy: async () => { order.push("client.destroy"); } },
      mongoose: { connection: { close: async () => { order.push("mongo.close"); } } },
      activeLocks: new Map<string, string>(),
      releaseDbLock: async () => undefined,
      cronController: { stop: () => { order.push("cron.stop"); } },
      housekeeping: { stop: () => { order.push("housekeeping.stop"); } },
      redis: { close: async () => { order.push("redis.close"); } },
      adminAlert: async () => undefined,
      errorMessage: (e: unknown) => requiredText(e),
      errorDetail: (e: unknown) => requiredText(e)
    }
  };
}

function fakeTimers(opts: { fireMs?: number[] } = {}) {
  const fired: number[] = [];
  mock.method(globalThis, "setTimeout", (fn: (...args: unknown[]) => void, ms?: number) => {
    if (opts.fireMs && typeof ms === "number" && opts.fireMs.includes(ms)) {
      queueMicrotask(() => { fired.push(ms); fn(); });
    }
    return fakeTimer();
  });
  mock.method(globalThis, "clearTimeout", () => undefined);
  return {
    get fired() { return fired; },
    restore() {
      mock.restoreAll();
    }
  };
}

test("shutdown waits for httpServer.close callback before continuing", async () => {
  const timers = fakeTimers();
  try {
    const { order, deps } = makeBaseDeps();
    let closeCb: ((err?: Error) => void) | null = null;
    const httpServer = {
      close(cb?: (err?: Error) => void) {

        closeCb = cb || null;
        return httpServer;
      }
    };

    const controller = createShutdownController({ ingress: createIngressActivityTracker(), stopOperationJournalRecovery: async () => undefined, backgroundTasks: [], stopIsolatedInspection: () => undefined, guildInvalidationChannel: { stop: async () => undefined }, ...deps, httpServer });

    const shutdownPromise = controller.shutdown("SIGTERM");

    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));

    assert.ok(order.includes("client.destroy"), "client.destroy should run before HTTP close");
    assert.ok(order.includes("mongo.close"), "mongo.close should run before HTTP close");

    if (!closeCb) {
      throw new Error("httpServer.close should have been invoked with a callback");
    }
    (closeCb as (err?: Error) => void)();
    await shutdownPromise;
  } finally {
    timers.restore();
  }
});

test("handleFatalProcessError clears the alert-budget timer once adminAlert wins the race", async () => {
  const previousExitCode = process.exitCode;

  type Handle = { id: number; ms: number; unrefed: boolean };
  const timers: Handle[] = [];
  let nextId = 1;
  const cleared = new Set<number>();

  mock.method(globalThis, "setTimeout", (_fn: (...args: unknown[]) => void, ms?: number): NodeJS.Timeout => {
    const id = nextId++;
    const handle: Handle = { id, ms: typeof ms === "number" ? ms : 0, unrefed: false };
    timers.push(handle);
    return makeFakeTimer({ __id: id }, () => { handle.unrefed = true; });
  });

  mock.method(globalThis, "clearTimeout", (handle: { __id?: number } | undefined) => {
    if (handle && typeof handle.__id === "number") cleared.add(handle.__id);
  });

  try {
    const { deps } = makeBaseDeps();
    const httpServer = {
      close(cb?: (err?: Error) => void) { if (cb) cb(); return httpServer; }
    };
    let adminAlertResolve!: () => void;
    const adminAlertPromise = new Promise<undefined>(resolve => {
      adminAlertResolve = () => resolve(undefined);
    });

    const controller = createShutdownController({
      ingress: createIngressActivityTracker(),
      stopOperationJournalRecovery: async () => undefined,
      backgroundTasks: [],
      stopIsolatedInspection: () => undefined,
      guildInvalidationChannel: { stop: async () => undefined },
      ...deps,
      httpServer,
      adminAlert: () => adminAlertPromise
    });

    controller.handleFatalProcessError("uncaughtException", new Error("boom"));

    const budgetTimer = timers.find(t => t.ms === 2000);
    assert.ok(budgetTimer, "budget timer must be scheduled");
    assert.equal(budgetTimer.unrefed, true, "budget timer must be unref'd so it doesn't keep the loop alive");
    assert.equal(cleared.has(budgetTimer.id), false, "budget timer not cleared yet — race still pending");

    adminAlertResolve();

    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(cleared.has(budgetTimer.id), true,
      "budget timer must be clearTimeout'd by the race's .finally so it doesn't keep refing the loop");
  } finally {
    process.exitCode = previousExitCode;
    mock.restoreAll();
  }
});

test("shutdown inchide Redis dupa housekeeping si inainte de Mongo", async () => {
  const timers = fakeTimers();
  try {
    const { order, deps } = makeBaseDeps();
    const httpServer = { close(cb?: (err?: Error) => void) { if (cb) cb(); return httpServer; } };
    const controller = createShutdownController({ ingress: createIngressActivityTracker(), stopOperationJournalRecovery: async () => undefined, backgroundTasks: [], stopIsolatedInspection: () => undefined, guildInvalidationChannel: { stop: async () => undefined }, ...deps, httpServer });
    await controller.shutdown("SIGTERM");
    assert.ok(order.indexOf("housekeeping.stop") < order.indexOf("redis.close"),
      "redis.close ruleaza dupa oprirea housekeeping-ului");
    assert.ok(order.indexOf("redis.close") < order.indexOf("mongo.close"),
      "redis.close ruleaza inainte de inchiderea Mongo");
  } finally {
    timers.restore();
  }
});

test("shutdown: o eroare la redis.close() e logata WARN dar nu blocheaza restul opririi", async () => {
  const timers = fakeTimers();
  try {
    const { order, deps } = makeBaseDeps();
    const warnings: string[] = [];
    const httpServer = { close(cb?: (err?: Error) => void) { if (cb) cb(); return httpServer; } };
    const controller = createShutdownController({
      ingress: createIngressActivityTracker(),
      stopOperationJournalRecovery: async () => undefined,
      backgroundTasks: [],
      stopIsolatedInspection: () => undefined,
      guildInvalidationChannel: { stop: async () => undefined },
      ...deps,
      logger: ((level: string, _context: string, message: string) => { if (level === "WARN") warnings.push(message); }) as LoggerFunction,
      redis: { close: async () => { throw new Error("redis indisponibil"); } },
      httpServer
    });
    await controller.shutdown("SIGTERM");
    assert.ok(order.includes("mongo.close"), "shutdown-ul continua pana la mongo.close chiar daca redis.close arunca");
    assert.ok(warnings.some(m => /redis/i.test(m)), "eroarea la redis.close e logata ca WARN");
  } finally {
    timers.restore();
  }
});

test("shutdown gives up after HTTP_CLOSE_BUDGET if close never fires its callback", async () => {
  const timers = fakeTimers({ fireMs: [3000] });
  try {
    const { deps } = makeBaseDeps();
    const httpServer = {

      close(_cb?: (err?: Error) => void) { return httpServer; }
    };
    const controller = createShutdownController({ ingress: createIngressActivityTracker(), stopOperationJournalRecovery: async () => undefined, backgroundTasks: [], stopIsolatedInspection: () => undefined, guildInvalidationChannel: { stop: async () => undefined }, ...deps, httpServer });
    await controller.shutdown("SIGTERM");
    assert.deepEqual(timers.fired, [3000],
      "the HTTP_CLOSE_BUDGET watchdog must fire when close never callbacks");
  } finally {
    timers.restore();
  }
});
