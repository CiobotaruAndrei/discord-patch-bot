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
import { sourceRegistry as scrapers, commandRuntimeInput, mongoPorts, raidIntervention, runtimeMongo, sourcePorts } from "./runtimeComposition.js";
import { createOperationJournalRuntime } from "../features/operation-journal/operationJournalRuntime.js";
import { createScheduledTaskRunner } from "./scheduler/scheduledTaskRunner.js";

const { logger, env } = runtimeMongo;

mongoose.set("updatePipeline", true);

const operationJournal = createOperationJournalRuntime({
  ...runtimeMongo,
  approvalModels: [runtimeMongo.PermissionRequestModel, runtimeMongo.AdRequestModel]
});
const OPERATION_JOURNAL_RECOVERY_MIN_AGE_MS = 5 * 60 * 1000;
const OPERATION_JOURNAL_RECOVERY_LIMIT = 100;
const OPERATION_JOURNAL_RECOVERY_INTERVAL_MS = 60 * 1000;
const operationJournalRecovery = createScheduledTaskRunner({
  logger,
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
    mongo: runtimeMongo, raidIntervention,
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

function startBot(role: BotRole): AppRuntime {
  logger("INFO", "BOOT", `Pornire bot in rol '${role}'`);
  const app = buildAppRuntime(role);
  app.registerProcessHandlers();
  app.start().catch(() => process.exit(1));
  return app;
}

function startFromEnv(): AppRuntime {
  return startBot(env.BOT_ROLE);
}

export { startBot, startFromEnv };
