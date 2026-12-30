"use strict";

import type mongoContext from "./mongoContext.js";

type MongoContextValue = typeof mongoContext;

export type MongoRepositoriesBundle = MongoContextValue["collections"] & Pick<
  MongoContextValue,
  "departedGuildStore" | "operatorActivity" | "raidIntervention" | "transactionRunner"
>;

export type MongoLocksBundle = Pick<
  MongoContextValue,
  "acquireDbLock" | "renewDbLock" | "releaseDbLock" | "activeLocks"
>;

export type MongoMigrationsBundle = Pick<MongoContextValue, "runMigrations" | "ALL_MIGRATIONS">;

export type MongoSnapshotsBundle = Pick<
  MongoContextValue,
  "saveFetchSnapshot" | "loadFetchSnapshot" | "loadDealsFetchSnapshots" | "loadSourceHealth" | "loadSourceActivity"
>;

export type MongoAdministrationBundle = Pick<MongoContextValue, "adminAlert" | "sendOperatorReport" | "setAdminAlertDiscordClient">;

type MongoPlatformBundle = Pick<
  MongoContextValue,
  "logger" | "env" | "requestContext" | "guildSettingsBus" | "waitForMongoReady"
>;

type MongoGuildCacheBundle = Pick<
  MongoContextValue,
  "getGuildSettings" | "guildLanguages" | "invalidateGuildCache" | "cleanGuildCache" | "getGuildCacheSize"
>;

type MongoOutboxStateBundle = Pick<MongoContextValue, "getOutboxPaused" | "setOutboxPaused">;

export interface MongoContextBundles {
  repositories: MongoRepositoriesBundle;
  locks: MongoLocksBundle;
  migrations: MongoMigrationsBundle;
  snapshots: MongoSnapshotsBundle;
  administration: MongoAdministrationBundle;
  platform: MongoPlatformBundle;
  guildCache: MongoGuildCacheBundle;
  outboxState: MongoOutboxStateBundle;
}

function selectMongoRepositories(context: MongoContextValue): MongoRepositoriesBundle {
  return {
    ...context.collections,
    departedGuildStore: context.departedGuildStore,
    operatorActivity: context.operatorActivity,
    raidIntervention: context.raidIntervention,
    transactionRunner: context.transactionRunner
  };
}

function selectMongoLocks(context: MongoLocksBundle): MongoLocksBundle {
  return {
    acquireDbLock: context.acquireDbLock,
    renewDbLock: context.renewDbLock,
    releaseDbLock: context.releaseDbLock,
    activeLocks: context.activeLocks
  };
}

function selectMongoMigrations(context: MongoMigrationsBundle): MongoMigrationsBundle {
  return {
    runMigrations: context.runMigrations,
    ALL_MIGRATIONS: context.ALL_MIGRATIONS
  };
}

function selectMongoSnapshots(context: MongoSnapshotsBundle): MongoSnapshotsBundle {
  return {
    saveFetchSnapshot: context.saveFetchSnapshot,
    loadFetchSnapshot: context.loadFetchSnapshot,
    loadDealsFetchSnapshots: context.loadDealsFetchSnapshots,
    loadSourceHealth: context.loadSourceHealth,
    loadSourceActivity: context.loadSourceActivity
  };
}

function selectMongoAdministration(context: MongoAdministrationBundle): MongoAdministrationBundle {
  return {
    adminAlert: context.adminAlert,
    sendOperatorReport: context.sendOperatorReport,
    setAdminAlertDiscordClient: context.setAdminAlertDiscordClient
  };
}

function selectMongoPlatform(context: MongoPlatformBundle): MongoPlatformBundle {
  return {
    logger: context.logger,
    env: context.env,
    requestContext: context.requestContext,
    guildSettingsBus: context.guildSettingsBus,
    waitForMongoReady: context.waitForMongoReady
  };
}

function selectMongoGuildCache(context: MongoGuildCacheBundle): MongoGuildCacheBundle {
  return {
    getGuildSettings: context.getGuildSettings,
    guildLanguages: context.guildLanguages,
    invalidateGuildCache: context.invalidateGuildCache,
    cleanGuildCache: context.cleanGuildCache,
    getGuildCacheSize: context.getGuildCacheSize
  };
}

function selectMongoOutboxState(context: MongoOutboxStateBundle): MongoOutboxStateBundle {
  return {
    getOutboxPaused: context.getOutboxPaused,
    setOutboxPaused: context.setOutboxPaused
  };
}

export function composeMongoContextBundles(context: MongoContextValue): MongoContextBundles {
  return {
    repositories: selectMongoRepositories(context),
    locks: selectMongoLocks(context),
    migrations: selectMongoMigrations(context),
    snapshots: selectMongoSnapshots(context),
    administration: selectMongoAdministration(context),
    platform: selectMongoPlatform(context),
    guildCache: selectMongoGuildCache(context),
    outboxState: selectMongoOutboxState(context)
  };
}
