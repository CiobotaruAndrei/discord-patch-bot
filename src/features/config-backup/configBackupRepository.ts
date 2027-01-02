"use strict";

import type { CollectionFilter, CollectionSort, CollectionUpdate } from "../../shared/collectionQueries.js";
import { randomUUID } from "crypto";
import { discountRebaseline, dlcRebaseline, updateRebaseline } from "../subscriptions/subscriptionStateRepository.js";
import { restoredFutureReleaseActivation } from "../future-release/futureReleaseGamesRepository.js";
import { restoredYouTubeChannels } from "../youtube/youtubeGuildConfigRepository.js";
import { dateNow } from "../../shared/clock.js";
import { jsonRecord } from "../../shared/unknownValues.js";
import { createdDocument } from "../../shared/persistenceOutcome.js";
import type { GuildSnapshotModel, GuildSnapshotUpdate } from "../guild-config/guildDocumentWrites.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import { sequentialRunner, type TransactionRunner } from "../../shared/transactionPort.js";
import type { ConfigBackupRecord, ServerAuditLogEntry } from "../admin-records/adminRecordsTypes.js";
import type { GuildConfigurationSettings, GuildSettings } from "../guild-config/guildSettingsTypes.js";
import { recordServerAuditEntry, type GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";


export interface GuildConfigBackupRecord {
  guildId: string;
  name: string;
  createdBy?: string;
  createdAt?: Date | string;
  snapshot?: Record<string, unknown>;
}

interface ConfigBackupQueryLike {
  sort: (spec: CollectionSort<"guildConfigBackups">) => ConfigBackupQueryLike;
  skip: (count: number) => ConfigBackupQueryLike;
  limit: (count: number) => ConfigBackupQueryLike;
  lean: () => Promise<GuildConfigBackupRecord[]>;
}

interface ConfigBackupFindOneLike {
  lean: () => Promise<GuildConfigBackupRecord | null>;
}

export interface ConfigBackupModelLike {
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"guildConfigBackups", Filter>, update: CollectionUpdate<"guildConfigBackups", Update>, options?: Record<string, unknown>) => Promise<WriteCounts>;
  deleteOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildConfigBackups", Filter>) => Promise<{ deletedCount?: number }>;
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildConfigBackups", Filter>) => ConfigBackupQueryLike;
  findOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildConfigBackups", Filter>) => ConfigBackupFindOneLike;
}

export const MAX_CONFIG_BACKUPS = 20;
export const CONFIG_BACKUP_KEYS: readonly (keyof GuildConfigurationSettings)[] = Object.freeze([
  "subscribed", "notificationChannelId", "discountsSubscribed", "discountChannelId",
  "minDiscountPercent", "includeFreeGames", "includePaidDiscounts", "notificationMode", "language",
  "updateMessageTemplate", "discountMessageTemplate", "currency",
  "enabledGames", "gameAliases", "timezone", "commandSnoozes", "enabledStores",
  "maxAbsolutePrice", "notificationRoleId", "discountRoleId", "adminAlertChannelId",
  "priceAlerts", "youtubeChannels", "youtubeNotificationChannelId", "youtubeNotificationsEnabled",
  "youtubeHasActivated", "youtubeFilters", "youtubeMessageTemplate", "youtubeChannelRoutes",
  "youtubeTitleIncludeWords", "watchlistGameSuggestions", "playerCountSubscribed",
  "playerCountChannelId", "playerCountGames", "futureReleaseGames", "futureReleaseSubscribed",
  "futureReleaseChannelId", "dlcSubscribed", "dlcChannelId",
  "digestEnabled", "digestChannelId", "digestHour"
]);

function cloneRecord(value: Record<string, unknown>): Record<string, unknown> {
  return jsonRecord(JSON.stringify(value));
}

export function normalizeBackupName(value: string): string {
  return value.trim().replace(/\s+/g, "-").toLowerCase().slice(0, 64);
}

export function buildConfigSnapshot(settings: GuildSettings | Readonly<Record<string, unknown>> | null): Record<string, unknown> {
  const source: object = settings ?? {};
  const snapshot: Record<string, unknown> = {};
  for (const key of CONFIG_BACKUP_KEYS) {
    const value: unknown = Reflect.get(source, key);
    if (value !== undefined) snapshot[key] = value instanceof Map ? Object.fromEntries(value) : value;
  }
  return cloneRecord(snapshot);
}

function toBackupDate(value: Date | string | undefined): Date {
  const date = value instanceof Date ? value : new Date(value ?? Number.NaN);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

function toBackupRecord(doc: GuildConfigBackupRecord): ConfigBackupRecord {
  return {
    name: doc.name,
    createdBy: doc.createdBy || "",
    createdAt: toBackupDate(doc.createdAt),
    snapshot: doc.snapshot ?? {}
  };
}

export async function findConfigBackup(model: Pick<ConfigBackupModelLike, "findOne">, guildId: string, name: string): Promise<ConfigBackupRecord | null> {
  const normalized = normalizeBackupName(name);
  const doc = await model.findOne({ guildId, name: normalized }).lean();
  return doc ? toBackupRecord(doc) : null;
}

export async function listConfigBackups(model: Pick<ConfigBackupModelLike, "find">, guildId: string): Promise<ConfigBackupRecord[]> {
  const docs = await model.find({ guildId }).sort({ createdAt: -1 }).skip(0).limit(MAX_CONFIG_BACKUPS).lean();
  return docs.map(toBackupRecord);
}

export async function findNewestConfigBackup(model: Pick<ConfigBackupModelLike, "find">, guildId: string): Promise<ConfigBackupRecord | null> {
  const [newest] = await model.find({ guildId }).sort({ createdAt: -1 }).skip(0).limit(1).lean();
  return newest ? toBackupRecord(newest) : null;
}

export async function saveConfigBackupRecord(
  model: Pick<ConfigBackupModelLike, "updateOne" | "find" | "deleteOne">,
  guildId: string,
  record: ConfigBackupRecord
): Promise<boolean> {
  const result = await model.updateOne(
    { guildId, name: record.name },
    { $set: { createdBy: record.createdBy, createdAt: record.createdAt, snapshot: record.snapshot } },
    { upsert: true }
  );
  if (!createdDocument(result)) return true;
  const overflow = await model.find({ guildId }).sort({ createdAt: -1 }).skip(MAX_CONFIG_BACKUPS).limit(1).lean();
  if (overflow.length === 0) return true;
  await model.deleteOne({ guildId, name: record.name, createdAt: record.createdAt });
  return false;
}

export function buildConfigRestoreUpdate(backup: ConfigBackupRecord, activationId: string): GuildSnapshotUpdate {
  const snapshot = backup.snapshot ?? {};
  const set: NonNullable<GuildSnapshotUpdate["$set"]> = {};
  const unset: NonNullable<GuildSnapshotUpdate["$unset"]> = {};
  for (const key of CONFIG_BACKUP_KEYS) {
    if (Object.prototype.hasOwnProperty.call(snapshot, key) && snapshot[key] !== undefined) {
      set[key] = snapshot[key];
    } else {
      unset[key] = "";
    }
  }
  const futureRelease = restoredFutureReleaseActivation(snapshot, activationId);
  if (futureRelease) {
    Object.assign(set, futureRelease);
    delete unset.futureReleaseGames;
  }
  Object.assign(set, restoredYouTubeChannels(snapshot, dateNow()));
  if (snapshot.subscribed === true) Object.assign(set, updateRebaseline());
  if (snapshot.discountsSubscribed === true) Object.assign(set, discountRebaseline());
  if (snapshot.dlcSubscribed === true) Object.assign(set, dlcRebaseline());
  return {
    ...(Object.keys(set).length > 0 ? { $set: set } : {}),
    ...(Object.keys(unset).length > 0 ? { $unset: unset } : {})
  };
}
export async function loadConfigBackupWithAudit(
  GuildModel: GuildSnapshotModel,
  GuildAuditLogModel: GuildAuditLogModelLike,
  guildId: string,
  backup: ConfigBackupRecord,
  audit: Omit<ServerAuditLogEntry, "serverId" | "at">,
  operationId?: string,
  runner?: TransactionRunner
): Promise<void> {
  const run = runner ?? sequentialRunner;
  await run.atomic("backup-load", async session => {
    const options = session ? { session } : undefined;
    await GuildModel.updateOne({ _id: guildId }, buildConfigRestoreUpdate(backup, operationId ?? randomUUID()), { upsert: true, ...(options ?? {}) });
    await recordServerAuditEntry(GuildAuditLogModel, guildId, audit, operationId, options);
  });
}

export async function deleteConfigBackup(model: Pick<ConfigBackupModelLike, "deleteOne">, guildId: string, name: string): Promise<boolean> {
  const normalized = normalizeBackupName(name);
  const result = await model.deleteOne({ guildId, name: normalized });
  return (result.deletedCount ?? 0) > 0;
}

export async function deleteConfigBackupWithAudit(
  model: Pick<ConfigBackupModelLike, "deleteOne">,
  GuildAuditLogModel: GuildAuditLogModelLike,
  guildId: string,
  name: string,
  audit: Omit<ServerAuditLogEntry, "serverId" | "at">,
  operationId?: string
): Promise<boolean> {
  const deleted = await deleteConfigBackup(model, guildId, name);
  if (deleted || operationId) await recordServerAuditEntry(GuildAuditLogModel, guildId, audit, operationId);
  return deleted;
}
