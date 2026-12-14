import test from "node:test";
import assert from "node:assert/strict";
import type { CombinedRuntimeDeps } from "../../app/appRuntime.js";
import type { CreateCronControllerDeps } from "../../app/scheduler/cron.js";
import type { CreateHousekeepingDeps, HousekeepingController } from "../../app/scheduler/housekeeping.js";
import type { CreateOutboxWorkerDeps, OutboxWorker } from "../../app/scheduler/outboxWorker.js";
import type { CreateHttpServerDeps } from "../../app/health/httpServer.js";
import type { RegisterDiscordEventsDeps, RegisterMongoEventsDeps } from "../../app/lifecycle/events.js";
import type { CreateShutdownControllerDeps, ShutdownController } from "../../app/lifecycle/shutdown.js";
import type { BotMetrics } from "../../app/health/metricsTypes.js";
import type { RateLimiter } from "../../app/health/rateLimitTypes.js";
import type { CronController } from "../../app/scheduler/schedulerTypes.js";
import type { ConfigLoadResult } from "../../config/configTypes.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";

type Expect<T extends true> = T;
type NotLooseRecord<T> = Record<string, unknown> extends T ? false : true;

export type _CronOptsNotLoose = Expect<NotLooseRecord<Parameters<CombinedRuntimeDeps["createCronController"]>[0]>>;
export type _HousekeepingOptsNotLoose = Expect<NotLooseRecord<Parameters<CombinedRuntimeDeps["createHousekeeping"]>[0]>>;
export type _OutboxOptsNotLoose = Expect<NotLooseRecord<Parameters<CombinedRuntimeDeps["createOutboxWorker"]>[0]>>;
export type _HttpOptsNotLoose = Expect<NotLooseRecord<Parameters<CombinedRuntimeDeps["createHttpServer"]>[0]>>;
export type _DiscordEventsOptsNotLoose = Expect<NotLooseRecord<Parameters<CombinedRuntimeDeps["registerDiscordEvents"]>[0]>>;
export type _MongoEventsOptsNotLoose = Expect<NotLooseRecord<Parameters<CombinedRuntimeDeps["registerMongoEvents"]>[0]>>;
export type _ShutdownOptsNotLoose = Expect<NotLooseRecord<Parameters<CombinedRuntimeDeps["createShutdownController"]>[0]>>;

export type _CronOptsAreRealDeps = Expect<Parameters<CombinedRuntimeDeps["createCronController"]>[0] extends CreateCronControllerDeps ? true : false>;
export type _HousekeepingOptsAreRealDeps = Expect<Parameters<CombinedRuntimeDeps["createHousekeeping"]>[0] extends CreateHousekeepingDeps ? true : false>;
export type _OutboxOptsAreRealDeps = Expect<Parameters<CombinedRuntimeDeps["createOutboxWorker"]>[0] extends CreateOutboxWorkerDeps ? true : false>;
export type _HttpOptsAreRealDeps = Expect<Parameters<CombinedRuntimeDeps["createHttpServer"]>[0] extends CreateHttpServerDeps ? true : false>;
export type _DiscordEventsOptsAreRealDeps = Expect<Parameters<CombinedRuntimeDeps["registerDiscordEvents"]>[0] extends RegisterDiscordEventsDeps ? true : false>;
export type _MongoEventsOptsAreRealDeps = Expect<Parameters<CombinedRuntimeDeps["registerMongoEvents"]>[0] extends RegisterMongoEventsDeps ? true : false>;
export type _ShutdownOptsAreRealDeps = Expect<Parameters<CombinedRuntimeDeps["createShutdownController"]>[0] extends CreateShutdownControllerDeps ? true : false>;

export type _CronReturnsController = Expect<ReturnType<CombinedRuntimeDeps["createCronController"]> extends CronController ? true : false>;
export type _HousekeepingReturnsController = Expect<ReturnType<CombinedRuntimeDeps["createHousekeeping"]> extends HousekeepingController ? true : false>;
export type _OutboxReturnsWorker = Expect<ReturnType<CombinedRuntimeDeps["createOutboxWorker"]> extends OutboxWorker ? true : false>;
export type _ShutdownReturnsController = Expect<ReturnType<CombinedRuntimeDeps["createShutdownController"]> extends ShutdownController ? true : false>;
export type _MetricsReturnIsBotMetrics = Expect<ReturnType<CombinedRuntimeDeps["createMetrics"]> extends BotMetrics ? true : false>;
export type _RateLimiterReturnIsTyped = Expect<ReturnType<CombinedRuntimeDeps["createRateLimiter"]> extends RateLimiter ? true : false>;
export type _LoadConfigReturnIsTyped = Expect<ReturnType<CombinedRuntimeDeps["loadConfig"]> extends ConfigLoadResult ? true : false>;
export type _MongoEnvIsRuntimeEnv = Expect<CombinedRuntimeDeps["mongo"]["env"] extends RuntimeEnv ? true : false>;

test("CombinedRuntimeDeps: factory-urile centrale au contracte din tipurile reale, nu Record<string, unknown>", () => {
  assert.ok(true,
    "aserțiunile sunt compile-time: tsc pica daca vreun factory din boot wiring regreseaza la Record<string, unknown> sau isi pierde tipul de retur");
});
