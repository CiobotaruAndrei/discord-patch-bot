import test from "node:test";
import assert from "node:assert/strict";

import type { BotConfig } from "../../config/configTypes.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import { createCronHealthWindow } from "../../app/scheduler/cronHealthWindow.js";
import { resolveCronScheduleConfig } from "../../app/scheduler/cronScheduleConfig.js";
import type { PeriodicCheck, PeriodicCheckCycle } from "../../features/notification-delivery/periodicCheck.js";
import { assertUniqueCheckLabels, checkSchedules, runCronJobs, startCronJobs } from "../../app/scheduler/cronJobRunner.js";
import { itemAt } from "../itemAt.js";

type HealthEnv = Pick<RuntimeEnv, "GLOBAL_HEALTH_WINDOW" | "GLOBAL_HEALTH_MIN_RATIO">;

function makeEnv(overrides: Partial<HealthEnv> = {}): HealthEnv {
  return { GLOBAL_HEALTH_WINDOW: 5, GLOBAL_HEALTH_MIN_RATIO: 40, ...overrides };
}

test("cronHealthWindow: sub prag programeaza un skip de backoff o singura data, apoi reia", () => {
  const health = createCronHealthWindow(makeEnv(), () => {}, "youtube");
  for (let i = 0; i < 5; i++) health.recordHealth(false, 100);
  assert.equal(health.shouldSkipForGlobalHealth(), true, "sub 40% -> skip programat");
  assert.equal(health.shouldSkipForGlobalHealth(), false, "urmatoarea verificare reseteaza fereastra si nu mai skip-uieste");
});

test("cronHealthWindow: peste prag nu skip-uieste si snapshot-ul raporteaza ratio + durata medie", () => {
  const health = createCronHealthWindow(makeEnv(), () => {}, "youtube");
  for (let i = 0; i < 5; i++) health.recordHealth(true, 200);
  assert.equal(health.shouldSkipForGlobalHealth(), false);
  const snap = health.getHealthSnapshot();
  assert.equal(snap.successRatio, 100);
  assert.equal(snap.windowSize, 5);
  assert.equal(snap.avgDurationMs, 200);
});

test("cronHealthWindow: fereastra e marginita la GLOBAL_HEALTH_WINDOW", () => {
  const health = createCronHealthWindow(makeEnv({ GLOBAL_HEALTH_WINDOW: 3 }), () => {}, "youtube");
  for (let i = 0; i < 10; i++) health.recordHealth(true, 50);
  assert.equal(health.getHealthSnapshot().windowSize, 3);
});

test("resolveCronScheduleConfig: interval nesuportat cade pe default-ul din config si avertizeaza", () => {
  const warns: string[] = [];
  const config: BotConfig = { checkIntervalMinutes: 15, games: [] };
  const env = { CRON_INTERVAL_MS: 17 * 60 * 1000, CRON_JITTER_MS: 20_000, CRON_CHECK_TIME_LIMIT_MS: 90_000 };
  const cfg = resolveCronScheduleConfig(config, env, (level, _c, msg) => { if (level === "WARN") warns.push(msg); });
  assert.equal(cfg.cronIntervalMs, 15 * 60 * 1000, "cade pe intervalul din config (15 min)");
  assert.ok(cfg.lockTtlMs >= cfg.cronIntervalMs + 60_000);
  assert.ok(cfg.heartbeatIntervalMs >= 15_000);
  assert.equal(cfg.checkTimeLimitMs, 90_000);
  assert.ok(warns.some(w => w.includes("nu este intr-o valoare suportata")));
});

const CYCLE: PeriodicCheckCycle = { client: { channels: { fetch: async () => null } }, games: [], shouldAbort: () => false };

function check(calls: string[], label: string, options: Partial<PeriodicCheck> = {}): PeriodicCheck {
  return { label, run: async () => { calls.push(label); }, ...options };
}

test("verificarile care impart cozile au un singur program, restul cate unul", () => {
  const schedules = checkSchedules([check([], "updates", { queues: "fills" }), check([], "dlc"), check([], "digest", { queues: "reads" }), check([], "youtube")]);
  assert.deepEqual(schedules.map(schedule => [schedule.name, schedule.checks.map(item => item.label)]), [
    ["notificationQueues", ["updates", "digest"]], ["dlc", ["dlc"]], ["youtube", ["youtube"]]
  ]);
  assert.deepEqual(checkSchedules([check([], "dlc")]).map(schedule => schedule.name), ["dlc"]);
});

test("verificarile care citesc cozile pornesc abia dupa ce toate cele care le scriu s-au terminat, chiar daca una a esuat", async () => {
  const calls: string[] = [];
  let finishDiscounts = (): void => undefined;
  const discounts = new Promise<void>(resolve => { finishDiscounts = resolve; });
  const jobs = startCronJobs([
    check(calls, "digest", { queues: "reads" }),
    { label: "updates", queues: "fills", run: () => { throw new Error("update-urile au esuat"); } },
    { label: "discounts", queues: "fills", run: async () => { await discounts; calls.push("discounts"); } },
    check(calls, "dlc")
  ], item => item.run(CYCLE));
  const finished = runCronJobs(jobs);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["dlc"], "coada de reduceri inca se scrie");
  finishDiscounts();
  assert.deepEqual((await finished).map(failure => failure.label), ["updates"]);
  assert.deepEqual(calls, ["dlc", "discounts", "digest"]);
});

test("doua verificari cu acelasi nume opresc pornirea: metricile si erorile lor nu s-ar mai putea deosebi", () => {
  assert.throws(() => assertUniqueCheckLabels([check([], "dlc"), check([], "dlc")]), /dlc/);
});

test("runCronJobs: intoarce doar joburile care au aruncat, cu labelul lor", async () => {
  const failures = await runCronJobs([
    { label: "ok", run: Promise.resolve(1) },
    { label: "boom", run: Promise.reject(new Error("x")) }
  ]);
  assert.equal(failures.length, 1);
  assert.equal(itemAt(failures, 0).label, "boom");
});
