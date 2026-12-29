"use strict";

import mongoose from "mongoose";
import crypto from "crypto";
import { performance } from "perf_hooks";
import { Client, GatewayIntentBits, Partials } from "discord.js";
import { loadConfig } from "../config/configLoader.js";
import { createMetrics } from "./health/metrics.js";
import { createRateLimiter } from "./health/rateLimit.js";
import { createHousekeeping } from "./scheduler/housekeeping.js";
import { createCronController } from "./scheduler/cron.js";
import { createOutboxWorker } from "./scheduler/outboxWorker.js";
import { createHttpServer } from "./health/httpServer.js";
import { registerDiscordEvents, registerMongoEvents } from "./lifecycle/events.js";
import { createShutdownController } from "./lifecycle/shutdown.js";
import { errorMessage, errorDetail } from "../shared/errors.js";
import { createAppRuntime } from "./appRuntime.js";
import { redisRuntime as redis } from "./runtimeComposition.js";
import type { AppRuntime, CombinedRuntimeDeps } from "./appRuntime.js";
import type { BotRole } from "../shared/botRole.js";


import commandRegistryFactories from "../features/command-registry/commandRegistry.js";
import { sourceRegistry as scrapers, commandRuntimeInput, mongoContextBundles, mongoPorts, sourcePorts } from "./runtimeComposition.js";
import { createOperationJournalRuntime } from "../features/operation-journal/operationJournalRuntime.js";
import { createScheduledTaskRunner } from "./scheduler/scheduledTaskRunner.js";

const { repositories, locks, migrations, snapshots, administration, platform, guildCache, outboxState } = mongoContextBundles;
const { logger, env, parseEnvNumber, requestContext, guildSettingsBus, waitForMongoReady } = platform;
const { cleanGuildCache, getGuildCacheSize, getGuildSettings } = guildCache;
const { getOutboxPaused } = outboxState;

mongoose.set("updatePipeline", true);

const operationJournal = createOperationJournalRuntime({
  OperationJournalModel: repositories.OperationJournalModel,
  GuildModel: repositories.GuildModel,
  GuildAuditLogModel: repositories.GuildAuditLogModel,
  GuildConfigBackupModel: repositories.GuildConfigBackupModel,
  GuildYoutubeErrorModel: repositories.GuildYoutubeErrorModel,
  GuildDeadLetterModel: repositories.GuildDeadLetterModel,
  PlayerCountWatchModel: repositories.PlayerCountWatchModel,
  approvalModels: [repositories.PermissionRequestModel, repositories.AdRequestModel],
  guildSliceModels: {
    moderation: repositories.GuildModerationModel,
    security: repositories.GuildSecurityModel,
    youtube: repositories.GuildYoutubeStateModel,
    "future-release": repositories.GuildFutureReleaseModel
  },
  transactionRunner: repositories.transactionRunner,
  logger
});
const OPERATION_JOURNAL_RECOVERY_MIN_AGE_MS = 5 * 60 * 1000;
const OPERATION_JOURNAL_RECOVERY_LIMIT = 100;
const OPERATION_JOURNAL_RECOVERY_INTERVAL_MS = 60 * 1000;
const operationJournalRecovery = createScheduledTaskRunner({
  intervalMs: OPERATION_JOURNAL_RECOVERY_INTERVAL_MS,
  task: async () => { await operationJournal.recoverPending({ olderThanMs: OPERATION_JOURNAL_RECOVERY_MIN_AGE_MS, limit: OPERATION_JOURNAL_RECOVERY_LIMIT }); },
  onResult: result => {
    if (result.status === "failed") {
      logger("ERROR", "OPERATION_JOURNAL", "Recuperarea operation journal a esuat", errorDetail(result.error));
    }
  }
});

const commands = commandRegistryFactories.createCommandRegistry(commandRuntimeInput);

function buildAppRuntime(role: BotRole): AppRuntime {
  const deps = {
    mongoose, crypto, performance, Client, GatewayIntentBits, Partials,
    ports: { mongo: mongoPorts, sources: sourcePorts },
    loadConfig, createMetrics, createRateLimiter, createHousekeeping,
    createCronController, createOutboxWorker, createHttpServer,
    registerDiscordEvents, registerMongoEvents, createShutdownController,
    errorMessage, errorDetail, redis,
    mongo: {
      logger, env, parseEnvNumber,
      guildSettingsBus,
      ...locks,
      waitForMongoReady, cleanGuildCache, getGuildCacheSize, getGuildSettings,
      ...administration,
      runMigrations: migrations.runMigrations,
      requestContext,
      loadFetchSnapshot: snapshots.loadFetchSnapshot,
      loadDealsFetchSnapshots: snapshots.loadDealsFetchSnapshots,
      loadSourceHealth: snapshots.loadSourceHealth,
      operatorActivity: repositories.operatorActivity,
      getOutboxPaused,
      GuildModel: repositories.GuildModel,
      GuildAuditLogModel: repositories.GuildAuditLogModel,
      GuildModerationModel: repositories.GuildModerationModel,
      GuildSecurityModel: repositories.GuildSecurityModel,
      PermissionRequestModel: repositories.PermissionRequestModel,
      ProtectedResourceModel: repositories.ProtectedResourceModel,
      WebhookSnapshotModel: repositories.WebhookSnapshotModel,
      MassModerationModel: repositories.MassModerationModel,
      RaidSnapshotModel: repositories.RaidSnapshotModel,
      RaidIncidentModel: repositories.RaidIncidentModel,
      AuditEntryClaimModel: repositories.AuditEntryClaimModel,
      ModerationCaseModel: repositories.ModerationCaseModel,
      AdRequestModel: repositories.AdRequestModel,
      AdAttemptModel: repositories.AdAttemptModel,
      NewAccountAlertDeliveryModel: repositories.NewAccountAlertDeliveryModel,
      ChannelLockRecoveryModel: repositories.ChannelLockRecoveryModel,
      raidIntervention: repositories.raidIntervention,
      departedGuildStore: repositories.departedGuildStore
    },
    commands, scrapers,
    recoverOperationJournal: () => operationJournal.recoverPending({ olderThanMs: OPERATION_JOURNAL_RECOVERY_MIN_AGE_MS, limit: OPERATION_JOURNAL_RECOVERY_LIMIT }),
    startOperationJournalRecovery: operationJournalRecovery.start,
    stopOperationJournalRecovery: operationJournalRecovery.stop
  } satisfies Omit<CombinedRuntimeDeps, "role">;
  switch (role) {
    case "web": return createAppRuntime({ ...deps, role });
    case "worker": return createAppRuntime({ ...deps, role });
    case "all": return createAppRuntime({ ...deps, role });
  }
}

function buildWebRuntime(): AppRuntime {
  return buildAppRuntime("web");
}

function buildWorkerRuntime(): AppRuntime {
  return buildAppRuntime("worker");
}

function startBot(role: BotRole): AppRuntime {
  logger("INFO", "BOOT", `Pornire bot in rol '${role}'`);
  const app = role === "web" ? buildWebRuntime() : role === "worker" ? buildWorkerRuntime() : buildAppRuntime(role);
  app.registerProcessHandlers();
  app.start().catch(() => process.exit(1));
  return app;
}

function startFromEnv(): AppRuntime {
  return startBot(env.BOT_ROLE);
}

export { startBot, startFromEnv };
