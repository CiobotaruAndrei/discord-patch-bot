import { createGuildSettingsEventBus } from "../../infra/mongo/guildSettingsEventBus.js";
import { testBootEnv } from "../runtimeEnvTestKit.js";
import { stubRuntimePorts } from "./runtimePortStubs.js";
import { createGameCatalog } from "../../config/gameCatalog.js";
import { inertModel, inertRuntimeModels } from "./inertRuntimeModels.js";
import test from "node:test";
import assert from "node:assert/strict";
import { GatewayIntentBits, MessagePayload, Partials, WebhookClient } from "discord.js";
import type { MessageCreateOptions } from "discord.js";
import { recordOf } from "../../shared/unknownValues.js";
import { createAppRuntime, createWebRuntime, createWorkerRuntime } from "../../app/appRuntime.js";
import type { AppRuntimeDeps, CombinedRuntimeDeps } from "../../app/appRuntime.js";
import { createShutdownController } from "../../app/lifecycle/shutdown.js";
import { registerDiscordEvents } from "../../app/lifecycle/events.js";
import type { BotRole } from "../../types.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { RegisterDiscordEventsDeps } from "../../app/lifecycle/events.js";
import { createMetrics } from "../../app/health/metrics.js";

process.env.MONGO_URI ||= "mongodb://localhost:27017/discord-patch-bot-test";
process.env.DISCORD_TOKEN ||= "test_discord_token";
process.env.DISCORD_CLIENT_ID ||= "test_discord_client_id";

function makeGraphHarness<R extends BotRole>(role: R) {
  const factoryCalls = { cron: 0, outbox: 0, housekeeping: 0, httpServer: 0 };
  const modelCalls = { newAccountReconcile: 0 };
  let eventsOpts: RegisterDiscordEventsDeps | undefined;
  let shutdownOpts: Parameters<AppRuntimeDeps["createShutdownController"]>[0] | undefined;

  class FakeClient {
    user = null;
    channels = { fetch: async () => null };
    login = async () => "ok";
    destroy = () => undefined;
    isReady = () => true;
    once = () => undefined;
    on = () => undefined;
  }

  const deps = {
    ports: stubRuntimePorts(),
    mongoose: {
      connect: async () => undefined,
      connection: { getClient: () => ({ on: () => undefined }), readyState: 1, close: async () => undefined, on: () => undefined }
    },
    crypto: { randomBytes: (size: number) => Buffer.alloc(size), timingSafeEqual: () => true },
    performance: { now: () => 0 },
    Client: FakeClient,
    GatewayIntentBits,
    Partials,
    loadConfig: () => ({ config: { games: [] }, games: [], catalog: createGameCatalog([]), configPath: "test-config.json" }),
    createMetrics,
    createRateLimiter: () => ({ check: () => true, prune: () => undefined, size: 0, retryAfterSeconds: 1 }),
    createHousekeeping: () => { factoryCalls.housekeeping++; return { start: () => undefined, stop: async () => undefined }; },
    createCronController: () => {
      factoryCalls.cron++;
      return {
        scheduleNextCron: () => undefined,
        runCronCycle: async () => undefined,
        stop: () => undefined,
        shouldAbortCron: () => false,
        getHealthSnapshot: () => ({ successRatio: null, windowSize: 0, healthSkipScheduled: false })
      };
    },
    createOutboxWorker: () => { factoryCalls.outbox++; return { start: () => undefined, stop: () => undefined, drainTick: async () => undefined }; },
    createHttpServer: () => {
      factoryCalls.httpServer++;
      return {
        on: () => undefined,
        listen: (_port: number | string, cb?: () => void) => { if (cb) cb(); },
        close: () => undefined
      };
    },
    registerDiscordEvents: (opts) => { eventsOpts = opts; },
    registerMongoEvents: () => undefined,
    createShutdownController: (opts) => {
      shutdownOpts = opts;
      return {
        shutdown: async () => undefined,
        handleFatalProcessError: () => undefined,
        registerProcessHandlers: () => undefined
      };
    },
    errorMessage: (err: unknown) => String(err),
    errorDetail: (err: unknown) => String(err),
    redis: {
      enabled: false,
      getClient: () => null,
      status: () => "disabled",
      connect: async () => undefined,
      close: async () => undefined
    },
    mongo: {
      guildSettingsBus: createGuildSettingsEventBus(),
      ...inertRuntimeModels(),
      NewAccountAlertDeliveryModel: {
        ...inertModel,
        updateMany: async () => { modelCalls.newAccountReconcile++; return { matchedCount: 0, modifiedCount: 0 }; }
      },
      logger: () => undefined,
      env: testBootEnv({ MONGO_URI: "mongodb://x", MONGO_MAX_POOL_SIZE: 5, PORT: "3000", DISCORD_TOKEN: "t" }),
      parseEnvNumber: (_n: string, d: number) => d,
      acquireDbLock: async () => "tok",
      renewDbLock: async () => true,
      releaseDbLock: async () => undefined,
      activeLocks: new Map(),
      waitForMongoReady: async () => true,
      cleanGuildCache: () => undefined,
      getGuildCacheSize: () => 0,
      adminAlert: async () => true,
      setAdminAlertDiscordClient: () => undefined,
      getOutboxPaused: async () => false,
      runMigrations: async () => ({ applied: [] }),
      requestContext: { run: <T>(_store: { requestId: string }, callback: () => T) => callback() },
      loadFetchSnapshot: async () => null,
      loadDealsFetchSnapshots: async () => []
    },
    commands: {
      checkForUpdates: async () => undefined,
      checkForDiscounts: async () => undefined,
      checkForDlcs: async () => undefined,
      checkForFutureReleases: async () => undefined,
      refreshPlayerCountSnapshots: async () => undefined,
      refreshReviewTrendSnapshots: async () => undefined,
      checkForDailyDigests: async () => undefined,
      checkForPersonalPriceAlerts: async () => undefined,
      checkForYouTube: async () => undefined,
      cleanCache: () => undefined,
      drainOutbox: async () => ({}),
      getCacheSizes: () => ({ single: 0, dlc: 0, updatesValid: false, dealsCurrenciesValid: 0, userCooldowns: 0 }),
      handleInteraction: async () => undefined,
      registerSlashCommands: async () => undefined,
      canSendEmbeds: () => true,
      setDealsCache: () => undefined,
      setGlobalCacheTtl: () => undefined,
      setUpdatesCache: () => undefined
    },
    scrapers: {
      attachMetrics: () => undefined,
      cleanEnrichedCache: () => undefined,
      getEnrichedCacheSize: () => 0,
      httpReq: async () => ({ data: null })
    }
  } satisfies Omit<CombinedRuntimeDeps, "role">;
  return {
    deps: { ...deps, role }, factoryCalls, modelCalls,
    getEventsOpts: () => {
      if (!eventsOpts) throw new Error("registerDiscordEvents nu a fost apelat");
      return eventsOpts;
    },
    getShutdownOpts: () => {
      if (!shutdownOpts) throw new Error("shutdown-ul nu a fost configurat");
      return shutdownOpts;
    }
  };
}

test("createWebRuntime: graful web NU construieste cron/outbox, dar porneste housekeeping pentru cache-urile locale", () => {
  const h = makeGraphHarness("web");
  const app = createWebRuntime(h.deps);
  assert.deepEqual(h.factoryCalls, { cron: 0, outbox: 0, housekeeping: 1, httpServer: 1 }, "web construieste partea comuna (http server + housekeeping), fara cron/outbox");
  assert.equal(app.cronController, null, "runtime-ul web nu expune cronController");
  assert.equal(app.outboxWorker, null, "runtime-ul web nu expune outboxWorker");
  const events = h.getEventsOpts();
  assert.equal(events.role, "web");
  assert.equal(typeof events.startHousekeeping, "function", "web primeste hook de housekeeping pentru cache-urile in-memory");
  assert.equal(events.scheduleNextCron, undefined, "web nu primeste hook de cron");
  assert.equal(events.startOutboxWorker, undefined, "web nu primeste hook de outbox");
  const shutdown = h.getShutdownOpts();
  assert.equal(shutdown.cronController, undefined, "shutdown-ul web nu are cron de oprit");
  assert.equal(shutdown.outboxWorker, undefined, "shutdown-ul web nu are outbox de oprit");
  assert.equal(typeof shutdown.housekeeping?.stop, "function", "shutdown-ul web opreste housekeeping-ul");
});

test("createWorkerRuntime: graful worker construieste subgraful complet de schedulere (review nou, Mare #4)", () => {
  const h = makeGraphHarness("worker");
  const app = createWorkerRuntime(h.deps);
  assert.deepEqual(h.factoryCalls, { cron: 1, outbox: 1, housekeeping: 1, httpServer: 1 }, "worker construieste cron + outbox + housekeeping + partea comuna");
  assert.notEqual(app.cronController, null, "runtime-ul worker expune cronController");
  assert.notEqual(app.outboxWorker, null, "runtime-ul worker expune outboxWorker");
  const events = h.getEventsOpts();
  assert.equal(events.role, "worker");
  assert.equal(typeof events.startHousekeeping, "function");
  assert.equal(typeof events.scheduleNextCron, "function");
  const shutdown = h.getShutdownOpts();
  assert.equal(typeof shutdown.cronController?.stop, "function", "shutdown-ul worker opreste cron-ul");
  assert.equal(typeof shutdown.housekeeping?.stop, "function", "shutdown-ul worker opreste housekeeping-ul");
});

test("createAppRuntime dispatch pe rol: 'web' -> graf web, 'worker' -> graf worker, 'all' -> graf complet", () => {
  const web = makeGraphHarness("web");
  createAppRuntime(web.deps);
  assert.deepEqual(web.factoryCalls, { cron: 0, outbox: 0, housekeeping: 1, httpServer: 1 });

  const worker = makeGraphHarness("worker");
  createAppRuntime(worker.deps);
  assert.deepEqual(worker.factoryCalls, { cron: 1, outbox: 1, housekeeping: 1, httpServer: 1 });

  const combined = makeGraphHarness("all");
  const combinedApp = createAppRuntime(combined.deps);
  assert.deepEqual(combined.factoryCalls, { cron: 1, outbox: 1, housekeeping: 1, httpServer: 1 }, "rolul 'all' => graful complet");
  assert.notEqual(combinedApp.cronController, null);
  assert.equal(combined.getEventsOpts().role, "all", "rolul ajunge la evenimente asa cum a fost cerut");
});

test("shutdown-ul real functioneaza fara subgraful de schedulere (graful web se inchide curat)", async () => {
  const logs: string[] = [];
  const controller = createShutdownController({
    lifecycle: { isShuttingDown: false },
    logger: (_level, _ctx, message) => { logs.push(message); },
    env: { SHUTDOWN_DRAIN_MS: 0 } as Pick<RuntimeEnv, "SHUTDOWN_DRAIN_MS">,
    client: { destroy: () => undefined },
    mongoose: { connection: { close: async () => undefined } },
    httpServer: { close: (cb?: (err?: Error) => void) => { if (cb) cb(); } },
    activeLocks: new Map(),
    releaseDbLock: async () => undefined,
    adminAlert: async () => undefined,
    errorMessage: (err: unknown) => String(err),
    errorDetail: (err: unknown) => String(err)
  });
  await assert.doesNotReject(async () => controller.shutdown("SIGTERM", 0), "shutdown fara cron/outbox/housekeeping nu arunca");
  assert.ok(logs.some(message => message.includes("SIGTERM")), "shutdown-ul a rulat efectiv");
});

test("web construieste feature-urile de gateway; worker NU le construieste deloc", () => {
  const web = makeGraphHarness("web");
  createWebRuntime(web.deps);
  const webEvents = web.getEventsOpts();
  assert.notEqual(webEvents.securityRuntime, undefined, "web reacționeaza la guildMemberAdd/messageCreate, deci are runtime de securitate");
  assert.notEqual(webEvents.permissionDelegationRuntime, undefined, "web reacționeaza la roleUpdate, deci are runtime de delegare");
  assert.notEqual(webEvents.serverEventLogRuntime, undefined, "web reacționeaza la evenimentele de server, deci are jurnal de evenimente");

  const worker = makeGraphHarness("worker");
  createWorkerRuntime(worker.deps);
  const workerEvents = worker.getEventsOpts();
  assert.equal(
    workerEvents.securityRuntime,
    undefined,
    "worker-ul primeste doar intent-ul Guilds: fara GuildMembers/MessageContent, runtime-ul de securitate nu poate fi apelat niciodata"
  );
  assert.equal(workerEvents.permissionDelegationRuntime, undefined, "fara intent-ul GuildModeration, delegarea de permisiuni e cod mort pe worker");
  assert.equal(workerEvents.serverEventLogRuntime, undefined, "fara intent-urile de moderare, jurnalul de evenimente e cod mort pe worker");
});

test("worker-ul nu incarca YARA si nu raporteaza un motor pe care nu il foloseste", () => {
  const web = makeGraphHarness("web");
  const webApp = createWebRuntime(web.deps);
  assert.equal(typeof webApp.metrics.yaraEngineAvailable, "number", "web raporteaza starea reala a motorului YARA");

  const worker = makeGraphHarness("worker");
  const workerApp = createWorkerRuntime(worker.deps);
  assert.equal(workerApp.metrics.yaraRulesLoaded, 0, "worker-ul nu citeste reguli YARA de pe disc");
  assert.equal(workerApp.metrics.yaraEngineAvailable, 0, "un worker fara scanare de continut nu are motor YARA activ");
  assert.equal(workerApp.metrics.threatReputationEngineConfigured, 0, "motorul de reputatie serveste doar cai de interactiune");
});

test("reconcilierea alertelor de cont nou ruleaza doar la start() dupa boot si doar unde alertele se trimit", async () => {
  const web = makeGraphHarness("web");
  const webApp = createWebRuntime(web.deps);
  await Promise.resolve();
  assert.equal(web.modelCalls.newAccountReconcile, 0, "nu ruleaza sincron inainte de conectarea la Mongo");
  await webApp.start();
  assert.equal(web.modelCalls.newAccountReconcile, 1, "web reconciliaza trimiterile blocate dupa bootStart()");

  const worker = makeGraphHarness("worker");
  const workerApp = createWorkerRuntime(worker.deps);
  await workerApp.start();
  assert.equal(
    worker.modelCalls.newAccountReconcile,
    0,
    "doua procese care reconciliaza aceeasi colectie la pornire se calca reciproc; worker-ul nu trimite alerte de cont nou, deci nu reconciliaza"
  );
});

test("task-urile de fundal apartin rolului cu schedulere, nu celui cu interactiuni", () => {
  const web = makeGraphHarness("web");
  createWebRuntime(web.deps);
  const webShutdown = web.getShutdownOpts();
  assert.equal(webShutdown.stopModerationCleanup, undefined, "web nu porneste curatarea periodica a sanctiunilor, deci nu are ce opri");
  assert.equal(webShutdown.stopChannelLockRecovery, undefined, "web nu porneste recuperarea lacatelor de canal");

  const worker = makeGraphHarness("worker");
  createWorkerRuntime(worker.deps);
  const workerShutdown = worker.getShutdownOpts();
  assert.equal(typeof workerShutdown.stopModerationCleanup, "function", "worker-ul opreste curatarea periodica pe care a pornit-o");
  assert.equal(typeof workerShutdown.stopChannelLockRecovery, "function", "worker-ul opreste recuperarea lacatelor pe care a pornit-o");
});

test("rolul 'all' pastreaza comportamentul dinainte: ambele jumatati sunt construite", async () => {
  const combined = makeGraphHarness("all");
  const app = createAppRuntime(combined.deps);
  await app.start();
  const events = combined.getEventsOpts();
  assert.notEqual(events.securityRuntime, undefined, "'all' ruleaza si interactiunile");
  assert.equal(typeof combined.getShutdownOpts().stopModerationCleanup, "function", "'all' ruleaza si schedulerele");
  assert.equal(combined.modelCalls.newAccountReconcile, 1, "'all' reconciliaza o singura data dupa boot");
  assert.notEqual(app.cronController, null);
});

test("rolurile cu interactiuni construiesc toate protectiile, nu doar pe cele cu dependinte la indemana", () => {
  const web = makeGraphHarness("web");
  createWebRuntime(web.deps);
  const events = web.getEventsOpts();
  const protections = [
    "securityRuntime", "permissionDelegationRuntime", "serverEventLogRuntime", "protectedResourceRuntime", "antiRaidRuntime",
    "adProtectionRuntime", "webhookGuardRuntime", "serverStructureGuardRuntime", "auditEntryClaim", "returningMemberTimeoutRuntime"
  ] as const;
  assert.deepEqual(protections.filter(name => events[name] === undefined), []);
});

test("createWebRuntime cu registerDiscordEvents real porneste housekeeping la ready fara cron/outbox", async () => {
  const h = makeGraphHarness("web");
  let readyHandler: (() => Promise<void> | void) | undefined;
  let housekeepingStarted = 0;
  class ReadyCaptureClient {
    user = { tag: "bot#0001" };
    channels = { fetch: async () => null };
    login = async () => "ok";
    destroy = () => undefined;
    isReady = () => true;
    once = (event: string, listener: (...args: unknown[]) => unknown) => {
      if (event === "ready") readyHandler = () => { void listener(); };
    };
    on = () => undefined;
  }
  createWebRuntime({
    ...h.deps,
    Client: ReadyCaptureClient,
    createHousekeeping: () => ({
      start: () => { housekeepingStarted++; },
      stop: async () => undefined
    }),
    registerDiscordEvents
  });
  assert.equal(typeof readyHandler, "function", "ready handler inregistrat");
  readyHandler?.();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(housekeepingStarted, 1, "housekeeping.start() a rulat efectiv la ready pe BOT_ROLE=web");
});

test("clientul Discord nu notifica pe nimeni implicit: un text repetat de la un membru nu poate porni @everyone", () => {
  const h = makeGraphHarness("web");
  const captured: Array<ConstructorParameters<AppRuntimeDeps["Client"]>[0]> = [];
  class OptionsCaptureClient {
    user = null;
    channels = { fetch: async () => null };
    login = async () => "ok";
    destroy = () => undefined;
    isReady = () => true;
    once = () => undefined;
    on = () => undefined;
    constructor(options: ConstructorParameters<AppRuntimeDeps["Client"]>[0]) {
      captured.push(options);
    }
  }
  createWebRuntime({
    ...h.deps,
    Client: OptionsCaptureClient
  });
  const target = new WebhookClient({ id: "1", token: "token-de-test" }, { allowedMentions: captured[0].allowedMentions });
  const mentions = (options: MessageCreateOptions) => recordOf(new MessagePayload(target, options).resolveBody().body).allowed_mentions;
  assert.deepEqual(mentions({ content: "compar pretul pentru **@everyone**" }), { parse: [] });
  assert.deepEqual(mentions({ content: "<@&1>", allowedMentions: { roles: ["1"] } }), { roles: ["1"] }, "notificarea ceruta explicit ramane");
});
