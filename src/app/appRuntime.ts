"use strict";

import type { ActiveLocks, BotRole, LifecycleState } from "../types.js";
import type { BotMetrics } from "./health/metricsTypes.js";
import type { RateLimiter } from "./health/rateLimitTypes.js";
import type { CronController } from "./scheduler/schedulerTypes.js";
import type { BotConfig, ConfigLoadResult, GameConfig } from "../config/configTypes.js";
import type { RuntimeEnv } from "../config/runtimeEnvTypes.js";
import type { CommandCacheSizes } from "../features/command-cache/commandCacheTypes.js";
import type { DealInfo, FetchResult } from "../sources/sourceTypes.js";
import type { CreateCronControllerDeps } from "./scheduler/cron.js";
import type { CreateHousekeepingDeps, HousekeepingController } from "./scheduler/housekeeping.js";
import type { CreateOutboxWorkerDeps, OutboxWorker } from "./scheduler/outboxWorker.js";
import type { CreateHttpServerDeps } from "./health/httpServer.js";
import type { RegisterDiscordEventsDeps, RegisterMongoEventsDeps } from "./lifecycle/events.js";
import type { LifecycleDiscordChannel, LifecycleDiscordInteraction, LifecycleEventClient } from "./lifecycle/lifecycleContracts.js";
import type { CreateShutdownControllerDeps, ShutdownController } from "./lifecycle/shutdown.js";
import type { OutboxDiscordClient } from "../features/notifications/outboundChannel.js";
import type { RedisRuntime } from "../infra/redis/redisClient.js";

import type {
  CommandRuntime,
  ScraperRuntime,
  HttpServerLike,
  DiscordClientLike,
  AppRuntimeDeps,
  RuntimeServices,
  Schedulers,
  AppRuntime,
  SharedRuntimeDeps,
  GatewayCapabilities,
  SchedulerCapabilities,
  WebRuntimeDeps,
  CombinedRuntimeDeps,
  WorkerRuntimeDeps
} from "./appRuntimeContracts.js";
export type {
  CommandRuntime,
  ScraperRuntime,
  HttpServerLike,
  DiscordClientLike,
  AppRuntimeDeps,
  RuntimeServices,
  Schedulers,
  AppRuntime,
  WebRuntimeDeps,
  WorkerRuntimeDeps,
  CombinedRuntimeDeps
} from "./appRuntimeContracts.js";

import { createRuntimeServices } from "./runtime/runtimeServices.js";
import { createSchedulers } from "./runtime/runtimeSchedulers.js";
import { createBootSequence, connectMongoWithRetry, hydrateStartupCaches } from "./runtime/bootSequence.js";
import { createGuildSettingsInvalidationChannel } from "../infra/redis/guildSettingsInvalidationChannel.js";
import { createThreatEngineMonitor } from "../features/command-security/threatEngineMonitor.js";
import { stopIsolatedInspection } from "../features/command-security/isolatedInspection.js";
import { createModerationLifecycleRuntime } from "../features/moderation/moderationLifecycleRuntime.js";
import { createModerationStore } from "../features/moderation/moderationStore.js";
import { createGatewayFeatureRuntimes, createInactiveGatewayFeatureRuntimes } from "./runtime/gatewayFeatureRuntimes.js";
import { createIdleSchedulerFeatureTasks, createSchedulerFeatureTasks } from "./runtime/schedulerFeatureTasks.js";
import type { ActiveGatewayFeatureRuntimes, GatewayFeatureRuntimes } from "./runtime/gatewayFeatureRuntimes.js";
import type { SchedulerFeatureTasks } from "./runtime/schedulerFeatureTasks.js";
import { createAntiRaidSweepTask } from "../features/command-security/antiRaidSweepTask.js";

type ModerationLifecycle = ReturnType<typeof createModerationLifecycleRuntime>;

type RuntimeComposition = {
  readonly role: BotRole;
  readonly gateway: GatewayFeatureRuntimes;
  readonly tasks: SchedulerFeatureTasks;
  readonly schedulers: Schedulers | null;
  readonly moderationLifecycleRuntime: ModerationLifecycle;
};

function assembleAppRuntime(deps: SharedRuntimeDeps, services: RuntimeServices, composition: RuntimeComposition): AppRuntime {
  const { createHttpServer, registerDiscordEvents, registerMongoEvents, createShutdownController, errorMessage, errorDetail, mongoose, crypto, mongo } = deps;
  const { logger, env, getGuildCacheSize, activeLocks, releaseDbLock, requestContext, adminAlert } = mongo;
  const { gateway, tasks, schedulers, moderationLifecycleRuntime } = composition;

  const { client, metrics, lifecycle, ingress, rateLimiter } = services;

  const httpServer = createHttpServer({
    mongoose, crypto, env, client, metrics, recorders: services.recorders.httpServer, logger, commands: deps.commands,
    getGuildCacheSize, scrapers: deps.scrapers, activeLocks, rateLimiter,
    cronController: schedulers?.cronController ?? null
  });

  registerDiscordEvents({
    client, logger, commands: deps.commands, metrics: services.recorders, env, adminAlert, requestContext, games: services.games, crypto,
    ingress, isShuttingDown: () => lifecycle.isShuttingDown,
    errorMessage, errorDetail,
    startHousekeeping: schedulers?.housekeeping.start,
    scheduleNextCron: schedulers?.cronController.scheduleNextCron,
    startOutboxWorker: schedulers?.outboxEnabled === true ? schedulers.outboxWorker.start : undefined,
    role: composition.role,
    securityRuntime: gateway.securityRuntime,
    permissionDelegationRuntime: gateway.permissionDelegationRuntime,
    moderationLifecycleRuntime,
    serverEventLogRuntime: gateway.serverEventLogRuntime,
    protectedResourceRuntime: gateway.protectedResourceRuntime,
    antiRaidRuntime: gateway.antiRaidRuntime,
    adProtectionRuntime: gateway.adProtectionRuntime,
    webhookGuardRuntime: gateway.webhookGuardRuntime,
    serverStructureGuardRuntime: gateway.serverStructureGuardRuntime,
    auditEntryClaim: gateway.auditEntryClaim
  });
  registerMongoEvents({ mongoose, logger, errorMessage });

  const guildInvalidationChannel = createGuildSettingsInvalidationChannel({ redis: deps.redis, logger, bus: mongo.guildSettingsBus });

  const antiRaidRuntime = gateway.antiRaidRuntime;
  const antiRaidSweep = antiRaidRuntime
    ? createAntiRaidSweepTask({ sweep: () => antiRaidRuntime.sweep(), logger })
    : null;

  const shutdownController = createShutdownController({
    lifecycle, logger, env, client, mongoose, httpServer, activeLocks, ingress,
    releaseDbLock, cronController: schedulers?.cronController, outboxWorker: schedulers?.outboxWorker, housekeeping: schedulers?.housekeeping, adminAlert,
    redis: deps.redis, guildInvalidationChannel, stopOperationJournalRecovery: deps.stopOperationJournalRecovery,
    stopModerationCleanup: tasks.moderationCleanup ? tasks.moderationCleanup.stop : undefined,
    stopChannelLockRecovery: tasks.channelLockRecovery ? tasks.channelLockRecovery.stop : undefined,
    stopIsolatedInspection,
    stopAntiRaidSweep: antiRaidSweep ? antiRaidSweep.stop : undefined,
    errorMessage, errorDetail
  });

  const bootStart = createBootSequence(deps, {
    client,
    httpServer,
    guildInvalidationChannel,
    recoverOperationJournal: deps.recoverOperationJournal,
    startOperationJournalRecovery: deps.startOperationJournalRecovery
  });
  async function start(): Promise<void> {
    await bootStart();
    await moderationLifecycleRuntime.reconcileClient(client);
    tasks.moderationCleanup?.start();
    tasks.channelLockRecovery?.start();
    antiRaidSweep?.start();
  }

  return {
    start,
    stop: (signal: string, exitCode?: number) => shutdownController.shutdown(signal, exitCode),
    registerProcessHandlers: () => shutdownController.registerProcessHandlers(),
    cronController: schedulers?.cronController ?? null,
    outboxWorker: schedulers?.outboxWorker ?? null,
    httpServer,
    metrics
  };
}

function composeGatewayFeatures(deps: SharedRuntimeDeps & GatewayCapabilities, services: RuntimeServices): ActiveGatewayFeatureRuntimes {
  const recorders = services.recorders;
  const threatEngineMonitor = createThreatEngineMonitor({ metrics: recorders.threatEngine, logger: deps.mongo.logger });
  const gateway = createGatewayFeatureRuntimes({
    mongo: deps.mongo,
    client: services.client,
    metrics: services.metrics,
    recorders,
    scrapers: deps.scrapers,
    crypto: deps.crypto,
    onThreatDetails: threatEngineMonitor.onDetails,
    onThreatFailure: threatEngineMonitor.onFailure
  });
  const antiRaid = gateway.antiRaidRuntime;
  deps.mongo.raidIntervention.bind(guildId => antiRaid.tick(guildId));
  deps.mongo.raidIntervention.bindBaseline(guildId => antiRaid.captureBaseline(guildId));
  return gateway;
}

function composeModerationLifecycle({ mongo }: SharedRuntimeDeps): ModerationLifecycle {
  const store = createModerationStore(mongo.GuildModel, mongo.GuildModerationModel, guildId => {
    mongo.logger("INFO", "MODERATION_STORE", "Starea de moderare a fost mutata in colectia dedicata", { guildId });
  });
  return createModerationLifecycleRuntime(store, mongo.logger);
}

function composeSchedulerTasks(
  deps: SharedRuntimeDeps & SchedulerCapabilities,
  services: RuntimeServices,
  moderationLifecycleRuntime: ModerationLifecycle
): SchedulerFeatureTasks {
  return createSchedulerFeatureTasks({
    mongo: deps.mongo,
    client: services.client,
    recorders: services.recorders,
    moderationLifecycleRuntime,
    errorMessage: deps.errorMessage,
    errorDetail: deps.errorDetail
  });
}

function createWebRuntime(deps: WebRuntimeDeps): AppRuntime {
  const services = createRuntimeServices(deps);
  return assembleAppRuntime(deps, services, {
    role: deps.role,
    gateway: composeGatewayFeatures(deps, services),
    tasks: createIdleSchedulerFeatureTasks(),
    schedulers: null,
    moderationLifecycleRuntime: composeModerationLifecycle(deps)
  });
}

function createWorkerRuntime(deps: WorkerRuntimeDeps): AppRuntime {
  const services = createRuntimeServices(deps);
  const moderationLifecycleRuntime = composeModerationLifecycle(deps);
  return assembleAppRuntime(deps, services, {
    role: deps.role,
    gateway: createInactiveGatewayFeatureRuntimes(services.recorders.threatSurface),
    tasks: composeSchedulerTasks(deps, services, moderationLifecycleRuntime),
    schedulers: createSchedulers(deps, services),
    moderationLifecycleRuntime
  });
}

function createCombinedRuntime(deps: CombinedRuntimeDeps): AppRuntime {
  const services = createRuntimeServices(deps);
  const moderationLifecycleRuntime = composeModerationLifecycle(deps);
  return assembleAppRuntime(deps, services, {
    role: deps.role,
    gateway: composeGatewayFeatures(deps, services),
    tasks: composeSchedulerTasks(deps, services, moderationLifecycleRuntime),
    schedulers: createSchedulers(deps, services),
    moderationLifecycleRuntime
  });
}

function createAppRuntime(deps: AppRuntimeDeps): AppRuntime {
  switch (deps.role) {
    case "web": return createWebRuntime(deps);
    case "worker": return createWorkerRuntime(deps);
    case "all": return createCombinedRuntime(deps);
  }
}

export { createAppRuntime, createWebRuntime, createWorkerRuntime, createRuntimeServices, createSchedulers, connectMongoWithRetry, hydrateStartupCaches, createBootSequence };
