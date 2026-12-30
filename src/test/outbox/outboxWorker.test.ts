import test from "node:test";
import type { BotMetrics } from "../../app/health/metricsTypes.js";
import { createMetrics } from "../../app/health/metrics.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import assert from "node:assert/strict";
import { createOutboxWorker, OUTBOX_DRAIN_LOCK_NAME } from "../../app/scheduler/outboxWorker.js";
import type { CreateOutboxWorkerDeps, OutboxDrainResult } from "../../app/scheduler/outboxWorker.js";
import type { createOutboxServices } from "../../features/notification-outbox/outboxRuntimeFactory.js";
import type { DrainOutboxResult } from "../../features/notification-delivery/outboxTypes.js";

type WorkerDrainReturn = Awaited<ReturnType<CreateOutboxWorkerDeps["drainOutbox"]>>;
const workerDrainResultStaysTyped: [WorkerDrainReturn] extends [OutboxDrainResult]
  ? ([OutboxDrainResult] extends [WorkerDrainReturn] ? true : never)
  : never = true;

type FactoryDrainReturn = Awaited<ReturnType<ReturnType<typeof createOutboxServices>["drainOutbox"]>>;
const factoryGuaranteesDrainResult: [FactoryDrainReturn] extends [DrainOutboxResult] ? true : never = true;

test("contract compile-time: drainOutbox garanteaza OutboxDrainResult pe tot lantul, fara unknown si fara cast in recordDrain (review nou, Mediu #14)", () => {
  assert.equal(workerDrainResultStaysTyped, true, "CreateOutboxWorkerDeps.drainOutbox returneaza exact OutboxDrainResult; daca cineva reintroduce `| unknown`, asertarea de tip pica la compilare");
  assert.equal(factoryGuaranteesDrainResult, true, "createOutboxServices().drainOutbox garanteaza DrainOutboxResult");
});

interface DrainResult { total?: number; sent?: number; retried?: number; deadLettered?: number; queued?: number; deliveryMsTotal?: number; oldestJobAgeMs?: number; recoveryDuplicates?: number; recoveryFetches?: number; recoveryFailures?: number; recoveryMarkerMissing?: number; markSentFailures?: number; deleteFailures?: number; deadLetterFailures?: number }
interface Harness {
  drainCalls: number;
  releaseCalls: Array<{ jobName: string; token: string }>;
  acquireCalls: number;
  lockTtls: number[];
  alertKinds: string[];
  lastShouldAbort?: (() => boolean);
  metrics: BotMetrics;
}

function makeWorker(overrides: {
  lockToken?: string | null;
  readyState?: number;
  clientReady?: boolean;
  clientUser?: { id?: string } | null;
  shuttingDown?: boolean;
  drainThrows?: boolean;
  drainResult?: DrainResult;
  drainResults?: DrainResult[];
  drainLimit?: number;
  perJobBudgetMs?: number;
  paused?: boolean;
  pauseThrows?: boolean;
  renewDbLock?: (jobName: string, token: string, ttlMs: number) => Promise<boolean>;
  drainGate?: Promise<void>;
} = {}) {
  const harness: Harness = {
    drainCalls: 0,
    releaseCalls: [],
    acquireCalls: 0,
    lockTtls: [],
    alertKinds: [],
    metrics: createMetrics()
  };
  const lifecycle = { isShuttingDown: overrides.shuttingDown ?? false };
  const worker = createOutboxWorker({
    mongoose: { connection: { readyState: overrides.readyState ?? 1 } },
    client: { isReady: () => overrides.clientReady ?? true, user: overrides.clientUser === undefined ? { id: "bot-1" } : overrides.clientUser, channels: { fetch: async () => null } },
    logger: () => undefined,
    env: { NOTIFICATION_OUTBOX_DRAIN_INTERVAL_MS: 15_000, NOTIFICATION_OUTBOX_LOCK_TTL_MS: undefined },
    acquireDbLock: async (jobName: string, ttlMs: number) => {
      harness.acquireCalls++;
      harness.lockTtls.push(ttlMs);
      assert.equal(jobName, OUTBOX_DRAIN_LOCK_NAME, "worker-ul foloseste lock-ul dedicat outbox_drain");
      return overrides.lockToken === undefined ? "lock-token" : overrides.lockToken;
    },
    renewDbLock: overrides.renewDbLock ?? (async () => true),
    releaseDbLock: async (jobName: string, token: string) => {
      harness.releaseCalls.push({ jobName, token });
    },
    drainOutbox: async (_client: unknown, shouldAbort?: () => boolean) => {
      harness.drainCalls++;
      harness.lastShouldAbort = shouldAbort;
      if (overrides.drainGate) await overrides.drainGate;
      if (overrides.drainThrows) throw new Error("drain boom");
      return overrides.drainResults?.shift() ?? overrides.drainResult ?? { sent: 0, retried: 0, deadLettered: 0, queued: 0 };
    },
    lifecycle,
    metrics: createMetricRecorders(harness.metrics).outbox,
    adminAlert: async (kind: string) => { harness.alertKinds.push(kind); return undefined; },
    isPaused: overrides.pauseThrows
      ? async () => { throw new Error("pause check boom"); }
      : overrides.paused === undefined ? undefined : async () => overrides.paused === true,
    errorMessage: (err: unknown) => err instanceof Error ? err.message : String(err),
    drainLimit: overrides.drainLimit ?? 50,
    perJobBudgetMs: overrides.perJobBudgetMs ?? 7000
  });
  return { worker, harness, lifecycle };
}

test("outboxWorker: drainTick drenza sub lock si elibereaza lock-ul", async () => {
  const { worker, harness } = makeWorker();
  await worker.drainTick();
  assert.equal(harness.acquireCalls, 1);
  assert.equal(harness.drainCalls, 1, "drain apelat o data cand lock-ul e obtinut");
  assert.equal(harness.releaseCalls.length, 1, "lock-ul este eliberat dupa drain");
  assert.deepEqual(harness.releaseCalls[0], { jobName: OUTBOX_DRAIN_LOCK_NAME, token: "lock-token" });
  assert.ok(harness.metrics.outboxLastDrainAt > 0, "o drenare reusita actualizeaza timestamp-ul ultimei drenari");
  worker.stop();
});

test("outboxWorker: pe pauza -> nu acceseaza lock-ul, nu drenza si nu actualizeaza timestamp-ul (staleness vizibil)", async () => {
  const { worker, harness } = makeWorker({ paused: true });
  await worker.drainTick();
  assert.equal(harness.acquireCalls, 0, "pe pauza nu incearca lock-ul");
  assert.equal(harness.drainCalls, 0, "pe pauza nu drenza");
  assert.equal(harness.metrics.outboxLastDrainAt, 0, "fara drenare, timestamp-ul ramane vechi -> bot_outbox_last_drain_age_seconds creste");
  worker.stop();
});

test("outboxWorker: nu pe pauza -> drenza normal", async () => {
  const { worker, harness } = makeWorker({ paused: false });
  await worker.drainTick();
  assert.equal(harness.drainCalls, 1, "fara pauza drenza normal");
  worker.stop();
});

test("outboxWorker: citirea flagului de pauza esueaza -> fail-closed (nu drenza, incrementeaza outboxPauseCheckFailures)", async () => {
  const { worker, harness } = makeWorker({ pauseThrows: true });
  await worker.drainTick();
  assert.equal(harness.acquireCalls, 0, "fail-closed: nu atinge lock-ul daca starea de pauza nu poate fi citita");
  assert.equal(harness.drainCalls, 0, "fail-closed: nu drenza cand starea de pauza e necunoscuta (vs fail-open vechi care continua)");
  assert.equal(harness.metrics.outboxPauseCheckFailures, 1, "esecul de citire a pauzei e numarat in metrica");
  worker.stop();
});

test("outboxWorker: lock detinut de alta instanta -> nu drenza, nu elibereaza", async () => {
  const { worker, harness } = makeWorker({ lockToken: null });
  await worker.drainTick();
  assert.equal(harness.acquireCalls, 1);
  assert.equal(harness.drainCalls, 0, "fara lock nu se drenza");
  assert.equal(harness.releaseCalls.length, 0, "nimic de eliberat daca lock-ul nu a fost obtinut");
  worker.stop();
});

test("outboxWorker: Mongo neconectat -> sare drenarea fara sa atinga lock-ul", async () => {
  const { worker, harness } = makeWorker({ readyState: 0 });
  await worker.drainTick();
  assert.equal(harness.acquireCalls, 0, "nu incearca lock daca Mongo nu e conectat");
  assert.equal(harness.drainCalls, 0);
  worker.stop();
});

test("outboxWorker: client Discord not ready -> sare drenarea", async () => {
  const { worker, harness } = makeWorker({ clientReady: false });
  await worker.drainTick();
  assert.equal(harness.acquireCalls, 0);
  assert.equal(harness.drainCalls, 0);
  worker.stop();
});

test("outboxWorker: client ready dar fara user (user.id lipsa) -> sare drenarea (review #12.2)", async () => {
  const { worker, harness } = makeWorker({ clientReady: true, clientUser: null });
  await worker.drainTick();
  assert.equal(harness.acquireCalls, 0, "nu ia lock-ul cu clientul fara bot id");
  assert.equal(harness.drainCalls, 0, "nu porneste drenarea fara user.id (livrarea ar esua tranzitoriu per job)");
  worker.stop();
});

test("outboxWorker: in shutdown drainTick iese imediat", async () => {
  const { worker, harness } = makeWorker({ shuttingDown: true });
  await worker.drainTick();
  assert.equal(harness.acquireCalls, 0);
  assert.equal(harness.drainCalls, 0);
  worker.stop();
});

test("outboxWorker: paseaza un shouldAbort catre drain care reflecta shutdown-ul (opreste intre joburi la pierderea proprietatii)", async () => {
  const { worker, harness, lifecycle } = makeWorker();
  await worker.drainTick();
  assert.equal(typeof harness.lastShouldAbort, "function", "worker-ul paseaza un predicat de abort catre drain");
  assert.equal(harness.lastShouldAbort?.(), false, "fara shutdown/lock pierdut, drain-ul nu se abandoneaza");
  lifecycle.isShuttingDown = true;
  assert.equal(harness.lastShouldAbort?.(), true, "shouldAbort devine true la shutdown");
  worker.stop();
});

test("outboxWorker: eroarea de drain este prinsa si lock-ul tot se elibereaza", async () => {
  const { worker, harness } = makeWorker({ drainThrows: true });
  await worker.drainTick();
  assert.equal(harness.drainCalls, 1);
  assert.equal(harness.releaseCalls.length, 1, "lock eliberat chiar daca drain arunca");
  worker.stop();
});

test("outboxWorker: actualizeaza metrics din rezultatul drenarii (countere + latenta + vechime)", async () => {
  const { worker, harness } = makeWorker({ drainResult: { sent: 3, retried: 1, deadLettered: 2, queued: 7, deliveryMsTotal: 1200, oldestJobAgeMs: 45_000, recoveryDuplicates: 2, recoveryFetches: 5, recoveryFailures: 1, recoveryMarkerMissing: 3, markSentFailures: 4, deleteFailures: 6, deadLetterFailures: 8 } });
  await worker.drainTick();
  assert.equal(harness.metrics.outboxDrains, 1, "numara ciclul de drenare");
  assert.equal(harness.metrics.outboxSent, 3);
  assert.equal(harness.metrics.outboxRetried, 1);
  assert.equal(harness.metrics.outboxDeadLettered, 2);
  assert.equal(harness.metrics.outboxQueueDepth, 7, "queue depth este un gauge setat la valoarea curenta");
  assert.equal(harness.metrics.outboxDeliveryMsTotal, 1200, "latenta cumulata de livrare");
  assert.equal(harness.metrics.outboxOldestJobAgeSeconds, 45, "vechimea celui mai vechi job in secunde");
  assert.equal(harness.metrics.outboxRecoveryDuplicates, 2, "duplicate prevenite la recovery");
  assert.equal(harness.metrics.outboxRecoveryFetches, 5, "fetch-uri istoric la recovery");
  assert.equal(harness.metrics.outboxRecoveryFailures, 1, "esecuri de verificare la recovery");
  assert.equal(harness.metrics.outboxRecoveryMarkerMissing, 3, "fetch reusit dar marker negasit -> re-trimis");
  assert.equal(harness.metrics.outboxMarkSentFailures, 4, "esecuri de marcare in istoricul de dedupe");
  assert.equal(harness.metrics.outboxDeleteFailures, 6, "esecuri de stergere a job-urilor procesate (-> bot_outbox_delete_failures)");
  assert.equal(harness.metrics.outboxDeadLetterWriteFailures, 8, "esecuri de scriere a auditului dead-letter (-> bot_outbox_deadletter_write_failures)");
  worker.stop();
});

test("outboxWorker: recoveryFailures > 0 declanseaza admin alert pentru permisiunea de citire istoric", async () => {
  const { worker, harness } = makeWorker({ drainResult: { sent: 1, recoveryFailures: 2 } });
  await worker.drainTick();
  assert.ok(harness.alertKinds.includes("outbox:recovery-read"), "alerteaza adminul cand nu poate citi istoricul canalului");
  worker.stop();
});

test("outboxWorker: markSentFailures > 0 declanseaza admin alert pentru risc de duplicare", async () => {
  const { worker, harness } = makeWorker({ drainResult: { sent: 1, markSentFailures: 1 } });
  await worker.drainTick();
  assert.ok(harness.alertKinds.includes("outbox:mark-sent"), "alerteaza adminul cand marcarea livrarii esueaza");
  worker.stop();
});

test("outboxWorker: deleteFailures > 0 declanseaza admin alert outbox:delete", async () => {
  const { worker, harness } = makeWorker({ drainResult: { sent: 1, deleteFailures: 1 } });
  await worker.drainTick();
  assert.ok(harness.alertKinds.includes("outbox:delete"), "alerteaza adminul cand stergerea job-urilor procesate esueaza");
  worker.stop();
});

test("outboxWorker: deadLetterFailures > 0 declanseaza admin alert outbox:deadletter-write", async () => {
  const { worker, harness } = makeWorker({ drainResult: { sent: 0, deadLetterFailures: 1 } });
  await worker.drainTick();
  assert.ok(harness.alertKinds.includes("outbox:deadletter-write"), "alerteaza adminul cand auditul dead-letter la expirare esueaza (job-urile NU au fost sterse)");
  worker.stop();
});

test("outboxWorker: drenare curata nu trimite niciun admin alert", async () => {
  const { worker, harness } = makeWorker({ drainResult: { sent: 5, retried: 0, deadLettered: 0, recoveryFailures: 0, markSentFailures: 0 } });
  await worker.drainTick();
  assert.equal(harness.alertKinds.length, 0, "fara esecuri nu exista alerte");
  worker.stop();
});

test("outboxWorker: lock detinut de alta instanta incrementeaza outboxLockAcquireFailures", async () => {
  const { worker, harness } = makeWorker({ lockToken: null });
  await worker.drainTick();
  assert.equal(harness.metrics.outboxLockAcquireFailures, 1, "esecul de lock e numarat");
  assert.equal(harness.drainCalls, 0);
  worker.stop();
});

test("outboxWorker: TTL-ul lock-ului se dimensioneaza din drainLimit (scalare cu volumul)", async () => {
  const small = makeWorker({ drainLimit: 50, perJobBudgetMs: 7000 });
  await small.worker.drainTick();
  small.worker.stop();
  const big = makeWorker({ drainLimit: 500, perJobBudgetMs: 7000 });
  await big.worker.drainTick();
  big.worker.stop();
  assert.equal(small.harness.lockTtls[0], 350_000, "50 * 7000 = 350000ms");
  assert.equal(big.harness.lockTtls[0], 3_500_000, "500 * 7000 = 3.5M, sub plafonul de 1h");
  assert.ok(big.harness.lockTtls[0] > small.harness.lockTtls[0], "TTL creste cu drainLimit");
});

test("outboxWorker: stop() asteapta drenarea in curs si eliberarea lock-ului, ca shutdown-ul sa nu inchida Mongo sub ea", async () => {
  let finishDrain: () => void = () => undefined;
  const { worker, harness } = makeWorker({ drainGate: new Promise<void>(resolve => { finishDrain = resolve; }) });
  const tick = worker.drainTick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(harness.drainCalls, 1, "drenarea a pornit");

  let stopped = false;
  const stopping = Promise.resolve(worker.stop()).then(() => { stopped = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stopped, false, "stop() nu se rezolva cat timp un drain e in zbor");

  finishDrain();
  await stopping;
  await tick;
  assert.equal(harness.releaseCalls.length, 1, "lock-ul e eliberat inainte ca stop() sa raporteze oprirea");
});

test("outboxWorker: cat timp coada mai are mesaje dupa un lot plin, urmatorul lot pleaca imediat", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { worker, harness } = makeWorker({ drainLimit: 2, drainResults: [{ total: 2 }, { total: 2 }, { total: 1 }] });
  const settle = async (): Promise<void> => { for (let step = 0; step < 20; step++) await Promise.resolve(); };
  worker.start();
  t.mock.timers.tick(15_000);
  await settle();
  assert.equal(harness.drainCalls, 1);
  for (const expected of [2, 3]) {
    t.mock.timers.tick(1);
    await settle();
    assert.equal(harness.drainCalls, expected);
  }
  t.mock.timers.tick(14_000);
  await settle();
  assert.equal(harness.drainCalls, 3, "cu coada golita, worker-ul revine la intervalul lui");
  t.mock.timers.tick(1_000);
  await settle();
  assert.equal(harness.drainCalls, 4);
  worker.stop();
});
