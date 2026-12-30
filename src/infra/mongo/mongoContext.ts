"use strict";

import { createFailureLog } from "../../shared/failureLog.js";
import type { TextPerLanguage } from "../../shared/language/botLanguage.js";
import type { ActiveLocks } from "./locks.js";
import type { CurrencyCode, CurrencyConfig, CurrencyRegistry, PriceValue } from "../../shared/currencyTypes.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { SystemTimes } from "./systemState.js";
import type { RunConcurrent } from "../../shared/concurrencyPort.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import type { FetchResult, ValidatedDealInfo } from "../../sources/sourceTypes.js";
import type { FeatureCollections } from "./models.js";
import { assertNoUndefinedExports } from "../../shared/assertCompleteExports.js";
import { createDeferredTransactionRunner } from "./transactionRunner.js";
import { routeGuildSliceWrites, type RoutedGuildWrites } from "./sliceRoutedGuildModel.js";
import type { TransactionRunner } from "../../shared/transactionPort.js";

function unroutedGuildReads(model: FeatureCollections["GuildModel"]) {
  return { find: model.find.bind(model), findById: model.findById.bind(model), db: model.db };
}

type RoutedGuildModelPort = RoutedGuildWrites & ReturnType<typeof unroutedGuildReads>;

type MongoRuntimeContext = {
  guildSettingsBus: GuildSettingsEventBus;
  mongoose: typeof import("mongoose");
  crypto: typeof import("node:crypto");
  axios: typeof import("axios").default;
  z: typeof import("zod").z;
  AsyncLocalStorage: typeof import("node:async_hooks").AsyncLocalStorage;
  logger: LoggerFunction;
  env: RuntimeEnv & { MONGO_URI: string; DISCORD_TOKEN: string };
  parseEnvNumber: (name: string, defaultValue: number, limits?: { min?: number; max?: number }) => number;
  runConcurrent: RunConcurrent;
  waitForMongoReady: (timeoutMs?: number) => Promise<boolean>;
  decodePendingDiscountSnapshot: (snapshot: unknown) => ValidatedDealInfo | null;
  decodeUpdateFetchSnapshot: (item: unknown) => FetchResult | null;
  withMongoRetry: <T>(fn: () => Promise<T>, options?: { retries?: number; label?: string }) => Promise<T>;
  transactionRunner: TransactionRunner;
  collections: Omit<FeatureCollections, "GuildModel"> & { GuildModel: RoutedGuildModelPort };
  CircuitBreakerModel: ReturnType<typeof attachModelsModule.buildFrom>["CircuitBreakerModel"];
  raidIntervention: RaidInterventionSeam;
  runRaidIntervention: (guildId: string) => Promise<boolean>;
  captureRaidBaseline: (guildId: string) => Promise<boolean>;
  captureWebhookBaseline: (guildId: string) => Promise<boolean>;
  saveFetchSnapshot: (id: string, payload: unknown) => Promise<void>;
  loadFetchSnapshot: (id: string) => Promise<{ payload: unknown; fetchedAt: Date } | null>;
  loadDealsFetchSnapshots: () => Promise<Array<{ currency: string; payload: unknown; fetchedAt: Date }>>;
  loadSourceHealth: () => Promise<import("../../sources/sourceHealth.js").SourceHealthDoc[]>;
  saveSourceAnswer: (answer: import("../../sources/sourceActivity.js").SourceAnswer) => Promise<void>;
  loadSourceActivity: () => Promise<import("../../sources/sourceActivity.js").SourceActivities>;
  departedGuildStore: DepartedGuildStore;
  operatorActivity: OperatorActivityStore;
  acquireDbLock: (jobName: string, ttlMs?: number) => Promise<string | null>;
  renewDbLock: (jobName: string, token: string, ttlMs?: number) => Promise<boolean>;
  releaseDbLock: (jobName: string, token: string) => Promise<void>;
  activeLocks: ActiveLocks;
  runMigrations: ReturnType<typeof createMigrations>["runMigrations"];
  ALL_MIGRATIONS: ReturnType<typeof createMigrations>["ALL_MIGRATIONS"];
  getSystemTimes: () => Promise<SystemTimes>;
  saveSystemTimes: (times: SystemTimes) => Promise<void>;
  saveSystemTime: (key: keyof SystemTimes, value: number) => Promise<void>;
  getOutboxPaused: () => Promise<boolean>;
  setOutboxPaused: (paused: boolean) => Promise<void>;
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  guildLanguages: GuildLanguageRunner;
  invalidateGuildCache: (guildId: string) => void;
  cleanGuildCache: () => void;
  getGuildCacheSize: () => number;
  adminAlert: (kind: string, title: TextPerLanguage, body: unknown, guildId?: string, subject?: string) => Promise<boolean>;
  sendOperatorReport: (buildPayload: () => OperatorReportPayload) => Promise<void>;
  setAdminAlertDiscordClient: (client: { user?: { id?: string } | null; channels: { fetch(channelId: string): Promise<unknown> | unknown } } | null) => void;
  SchemaDriftError: typeof SchemaDriftError;
  SUPPORTED_CURRENCIES: CurrencyRegistry;
  DEFAULT_CURRENCY: CurrencyCode;
  getCurrencyConfig: (code?: CurrencyCode | string | null) => CurrencyConfig;
  formatPrice: (value: PriceValue, currencyCode?: CurrencyCode | string | null) => string;
  requestContext: { run<T>(store: { requestId: string; abortSignal?: AbortSignal }, callback: () => T): T };
  getAbortSignal: () => AbortSignal | null;
};

import runtimeContextModule from "./runtime.js";
import { createLogging } from "../../shared/logging.js";
import { DEFAULT_CURRENCY, SUPPORTED_CURRENCIES, SchemaDriftError, formatPrice, getCurrencyConfig } from "../../shared/domain.js";
import { createEnv } from "../../shared/env.js";
import { runConcurrent } from "../../shared/concurrentWork.js";
import { createMongoRetry } from "./mongoRetry.js";
import { repeatCollectionCalls } from "./repeatedCollectionCalls.js";
import { decodePendingDiscountSnapshot, decodeUpdateFetchSnapshot } from "../../sources/fetchSnapshotDecoding.js";
import { mongoModelsWithDepartedGuilds as attachModelsModule } from "./departedGuildStore.js";
import type { DepartedGuildStore } from "../../features/guild-config/departedGuildCleanup.js";
import { operatorActivityModule } from "./operatorActivityStore.js";
import type { OperatorActivityStore } from "../../features/operator-report/operatorActivity.js";
import type { OperatorReportPayload } from "../../features/operator-report/weeklyOperatorReport.js";
import { createLocks } from "./locks.js";
import { createMigrations } from "./migrations.js";
import { createSystemState } from "./systemState.js";
import type { GuildLanguageRunner } from "../../shared/language/guildLanguage.js";
import { createGuildSettings } from "./guildSettings.js";
import { createAdminAlerts } from "./adminAlerts.js";
import { createFetchSnapshots } from "./fetchSnapshots.js";
import { createSourceHealth } from "./sourceHealth.js";
import { createGuildSettingsEventBus } from "./guildSettingsEventBus.js";
import type { GuildSettingsEventBus } from "./guildSettingsEventBus.js";
import { createRaidInterventionSeam } from "../../features/anti-raid/antiRaidInterventionSeam.js";
import type { RaidInterventionSeam } from "../../features/anti-raid/antiRaidInterventionSeam.js";

function buildMongoContextExports(context: MongoRuntimeContext): MongoRuntimeContext {
  return {
    guildSettingsBus: context.guildSettingsBus,
    mongoose: context.mongoose,
    crypto: context.crypto,
    axios: context.axios,
    z: context.z,
    AsyncLocalStorage: context.AsyncLocalStorage,
    logger: context.logger,
    env: context.env,
    parseEnvNumber: context.parseEnvNumber,
    runConcurrent: context.runConcurrent,
    waitForMongoReady: context.waitForMongoReady,
    decodePendingDiscountSnapshot: context.decodePendingDiscountSnapshot,
    decodeUpdateFetchSnapshot: context.decodeUpdateFetchSnapshot,
    withMongoRetry: context.withMongoRetry,
    transactionRunner: context.transactionRunner,
    collections: context.collections,
    CircuitBreakerModel: context.CircuitBreakerModel,
    runRaidIntervention: context.runRaidIntervention,
    captureRaidBaseline: context.captureRaidBaseline,
    captureWebhookBaseline: context.captureWebhookBaseline,
    raidIntervention: context.raidIntervention,
    saveFetchSnapshot: context.saveFetchSnapshot,
    loadFetchSnapshot: context.loadFetchSnapshot,
    loadSourceHealth: context.loadSourceHealth,
    saveSourceAnswer: context.saveSourceAnswer,
    loadSourceActivity: context.loadSourceActivity,
    loadDealsFetchSnapshots: context.loadDealsFetchSnapshots,
    departedGuildStore: context.departedGuildStore,
    operatorActivity: context.operatorActivity,
    acquireDbLock: context.acquireDbLock,
    renewDbLock: context.renewDbLock,
    releaseDbLock: context.releaseDbLock,
    activeLocks: context.activeLocks,
    runMigrations: context.runMigrations,
    ALL_MIGRATIONS: context.ALL_MIGRATIONS,
    getSystemTimes: context.getSystemTimes,
    saveSystemTimes: context.saveSystemTimes,
    saveSystemTime: context.saveSystemTime,
    getOutboxPaused: context.getOutboxPaused,
    setOutboxPaused: context.setOutboxPaused,
    getGuildSettings: context.getGuildSettings,
    guildLanguages: context.guildLanguages,
    invalidateGuildCache: context.invalidateGuildCache,
    cleanGuildCache: context.cleanGuildCache,
    getGuildCacheSize: context.getGuildCacheSize,
    adminAlert: context.adminAlert,
    sendOperatorReport: context.sendOperatorReport,
    setAdminAlertDiscordClient: context.setAdminAlertDiscordClient,
    SchemaDriftError: context.SchemaDriftError,
    SUPPORTED_CURRENCIES: context.SUPPORTED_CURRENCIES,
    DEFAULT_CURRENCY: context.DEFAULT_CURRENCY,
    getCurrencyConfig: context.getCurrencyConfig,
    formatPrice: context.formatPrice,
    requestContext: context.requestContext,
    getAbortSignal: context.getAbortSignal
  };
}

function requireBootEnv(env: RuntimeEnv): RuntimeEnv & { MONGO_URI: string; DISCORD_TOKEN: string } {
  if (!env.MONGO_URI || !env.DISCORD_TOKEN) {
    throw new Error("mongoContext: MONGO_URI si DISCORD_TOKEN trebuie validate inainte de compunerea runtime-ului");
  }
  return { ...env, MONGO_URI: env.MONGO_URI, DISCORD_TOKEN: env.DISCORD_TOKEN };
}

function createMongoContext(): MongoRuntimeContext {
  const guildSettingsBus = createGuildSettingsEventBus();
  const base = { ...runtimeContextModule, SchemaDriftError, SUPPORTED_CURRENCIES, DEFAULT_CURRENCY, getCurrencyConfig, formatPrice };
  const withLogging = { ...base, ...createLogging(base) };
  const withEnv = { ...withLogging, ...createEnv(withLogging) };
  const withMongoRetryRuntime = { ...withEnv, ...createMongoRetry(withEnv), runConcurrent, decodePendingDiscountSnapshot, decodeUpdateFetchSnapshot, guildSettingsBus };
  const withModels = { ...withMongoRetryRuntime, ...attachModelsModule.buildFrom(withMongoRetryRuntime) };
  for (const collection of Object.values(withModels.mongoose.connection.collections)) repeatCollectionCalls(collection, withModels.repeatOperation);
  const withLocks = { ...withModels, ...createLocks(withModels) };
  const withMigrations = { ...withLocks, ...createMigrations(withLocks) };
  const withSystemState = { ...withMigrations, ...createSystemState(withMigrations) };
  const withGuildSettings = { ...withSystemState, ...createGuildSettings(withSystemState) };
  const withOperatorActivity = { ...withGuildSettings, ...operatorActivityModule.buildFrom(withGuildSettings) };
  const withAdminAlerts = { ...withOperatorActivity, ...createAdminAlerts(withOperatorActivity) };
  const withFetchSnapshots = { ...withAdminAlerts, ...createFetchSnapshots(withAdminAlerts) };
  const withSourceHealth = { ...withFetchSnapshots, ...createSourceHealth(withFetchSnapshots) };
  guildSettingsBus.setErrorReporter((guildId, error) => {
    withSourceHealth.logger("WARN", "GUILD_EVENTS", `Listener GuildSettingsChanged a esuat pentru guild ${guildId}`, error);
  });
  const raidIntervention = createRaidInterventionSeam(createFailureLog(withSourceHealth.logger, "ANTI_RAID"));
  return assertNoUndefinedExports(buildMongoContextExports({
    ...withSourceHealth,
    env: requireBootEnv(withSourceHealth.env),
    collections: {
      ...withSourceHealth.collections,
      GuildModel: routeGuildSliceWrites(withSourceHealth.GuildModel, withSourceHealth.guildSlices, unroutedGuildReads(withSourceHealth.GuildModel))
    },
    transactionRunner: createDeferredTransactionRunner(withSourceHealth.mongoose, withSourceHealth.logger),
    raidIntervention,
    runRaidIntervention: raidIntervention.run,
    captureRaidBaseline: raidIntervention.captureBaseline,
    captureWebhookBaseline: raidIntervention.captureWebhookBaseline
  }), "mongoContext");
}

const mongoContext = Object.freeze({ ...createMongoContext() });

export default mongoContext;
