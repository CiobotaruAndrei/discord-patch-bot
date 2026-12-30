"use strict";

import crypto from "node:crypto";
import mongoose from "mongoose";

import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import { DEFAULT_CURRENCY, SUPPORTED_CURRENCIES } from "../../shared/domain.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { createAdminAlertCooldowns } from "./adminAlertCooldowns.js";
import { mongoModelsWithDepartedGuilds } from "./departedGuildStore.js";
import { createFetchSnapshots } from "./fetchSnapshots.js";
import { createGuildSettings } from "./guildSettings.js";
import { createGuildSettingsEventBus } from "./guildSettingsEventBus.js";
import { createLocks } from "./locks.js";
import { createMigrations } from "./migrations.js";
import { createMongoRetry } from "./mongoRetry.js";
import type { FeatureCollections } from "./models.js";
import { createOperatorActivityStore } from "./operatorActivityStore.js";
import { repeatCollectionCalls } from "./repeatedCollectionCalls.js";
import { routeGuildSliceWrites } from "./sliceRoutedGuildModel.js";
import { createSourceHealth } from "./sourceHealth.js";
import { createSystemState } from "./systemState.js";
import { createDeferredTransactionRunner } from "./transactionRunner.js";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export type MongoContext = ReturnType<typeof createMongoContext>;

function unroutedGuildReads(model: FeatureCollections["GuildModel"]) {
  return { find: model.find.bind(model), findById: model.findById.bind(model), db: model.db };
}

export function createMongoContext({ logger, env }: { logger: LoggerFunction; env: RuntimeEnv }) {
  const guildSettingsBus = createGuildSettingsEventBus();
  guildSettingsBus.setErrorReporter((guildId, error) => {
    logger("WARN", "GUILD_EVENTS", `Listener GuildSettingsChanged a esuat pentru guild ${guildId}`, error);
  });
  const { repeatOperation, ...connection } = createMongoRetry({ mongoose, logger, env });
  const { withMongoRetry } = connection;
  const models = mongoModelsWithDepartedGuilds.buildFrom({ mongoose, SUPPORTED_CURRENCIES, DEFAULT_CURRENCY, ONE_DAY_MS, env, guildSettingsBus });
  for (const collection of Object.values(mongoose.connection.collections)) repeatCollectionCalls(collection, repeatOperation);
  const { GuildModel, guildSlices, CircuitBreakerModel } = models;
  const locks = createLocks({ withMongoRetry, crypto, JobLockModel: models.JobLockModel, logger });

  return Object.freeze({
    connection,
    collections: { ...models.collections, GuildModel: routeGuildSliceWrites(GuildModel, guildSlices, unroutedGuildReads(GuildModel)) },
    stores: {
      departedGuildStore: models.departedGuildStore,
      operatorActivity: createOperatorActivityStore({ OperatorActivityModel: models.OperatorActivityModel, logger }),
      transactionRunner: createDeferredTransactionRunner(mongoose, logger)
    },
    locks,
    migrations: createMigrations({ mongoose, ...locks }),
    systemState: createSystemState({ SystemModel: models.SystemModel }),
    guildCache: { guildSettingsBus, ...createGuildSettings({ env, GuildModel, guildSettingsBus, guildSlices }) },
    alerts: createAdminAlertCooldowns({ env, AdminAlertCooldownModel: models.AdminAlertCooldownModel, logger }),
    snapshots: createFetchSnapshots({ FetchSnapshotModel: models.FetchSnapshotModel, withMongoRetry, logger }),
    sources: { CircuitBreakerModel, ...createSourceHealth({ CircuitBreakerModel }) }
  });
}
