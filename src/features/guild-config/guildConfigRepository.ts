"use strict";

import type { CurrencyCode } from "../../shared/currencyTypes.js";
import type { BotLanguage } from "../../shared/language/botLanguage.js";
import type { NotificationMode } from "../notifications/notificationTypes.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { ServerAuditLogEntry } from "../admin-records/adminRecordsTypes.js";
import { recordServerAuditEntry, type GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import { updatedDocument } from "../../shared/persistenceOutcome.js";
import { buildResetConfiguration } from "./guildConfigDefaults.js";
import { clearYoutubeErrors, type YoutubeErrorModelLike } from "../youtube/youtubeErrorsRepository.js";
import { clearDeadLetters, type DeadLetterModelLike } from "../notifications/deadLetterRepository.js";
import { sequentialRunner, type TransactionRunner } from "../../shared/transactionPort.js";

export type GuildConfigWriteResult = WriteCounts;

export interface GuildConfigWriteModelLike {
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown> | Record<string, unknown>[],
    options?: Record<string, unknown>
  ): Promise<GuildConfigWriteResult>;
}

export interface GuildPreferences {
  notificationMode?: NotificationMode;
  language?: BotLanguage;
}

export type NotificationRoleField = "notificationRoleId" | "discountRoleId";
export type MessageTemplateField = "updateMessageTemplate" | "discountMessageTemplate" | "youtubeMessageTemplate";

export async function savePreferences(GuildModel: GuildConfigWriteModelLike, guildId: string, preferences: GuildPreferences): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { ...preferences } }, { upsert: true });
}

export async function saveNotificationRole(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  fields: readonly NotificationRoleField[],
  roleId: string
): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: Object.fromEntries(fields.map(field => [field, roleId])) }, { upsert: true });
}

export async function clearNotificationRole(GuildModel: GuildConfigWriteModelLike, guildId: string, field: NotificationRoleField): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { [field]: null } }, { upsert: false });
}

export async function saveMessageTemplate(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  field: MessageTemplateField,
  text: string | null
): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { [field]: text } }, { upsert: true });
}

export async function resetWatchlist(GuildModel: GuildConfigWriteModelLike, guildId: string): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { enabledGames: [] } }, { upsert: true });
}

export async function addWatchlistGame(GuildModel: GuildConfigWriteModelLike, guildId: string, gameKey: string): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $addToSet: { enabledGames: gameKey } }, { upsert: true });
}

export async function removeWatchlistGame(GuildModel: GuildConfigWriteModelLike, guildId: string, gameKey: string | null): Promise<GuildConfigWriteResult> {
  return GuildModel.updateOne({ _id: guildId }, { $pull: { enabledGames: gameKey } });
}

export async function setCommandSnooze(GuildModel: GuildConfigWriteModelLike, guildId: string, key: string, until: Date): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { [`commandSnoozes.${key}`]: until } }, { upsert: true });
}

export async function clearCommandSnooze(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  key: string,
  now: Date = new Date()
): Promise<boolean> {
  const field = `commandSnoozes.${key}`;
  return updatedDocument(await GuildModel.updateOne({ _id: guildId, [field]: { $gt: now } }, { $unset: { [field]: "" } }));
}
export interface ApprovalCancellationModel {
  updateMany(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

interface GuildRecordsCleanup {
  deleteMany(filter: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

export async function resetGuildConfigurationWithAudit(
  GuildModel: GuildConfigWriteModelLike,
  GuildAuditLogModel: Pick<GuildAuditLogModelLike, "create" | "updateOne">,
  GuildYoutubeErrorModel: Pick<YoutubeErrorModelLike, "deleteMany">,
  GuildDeadLetterModel: Pick<DeadLetterModelLike, "deleteMany">,
  guildId: string,
  defaultCurrency: CurrencyCode,
  audit: Omit<ServerAuditLogEntry, "serverId" | "at">,
  operationId: string,
  runner?: TransactionRunner,
  PlayerCountWatchModel?: GuildRecordsCleanup,
  approvalModels: readonly ApprovalCancellationModel[] = []
): Promise<void> {
  const run = runner ?? sequentialRunner;
  await run.atomic("reset-config", async session => {
    const options = session ? { session } : undefined;
    await GuildModel.updateOne(
      { _id: guildId },
      { $set: buildResetConfiguration(defaultCurrency) },
      { upsert: true, ...(options ?? {}) }
    );
    await recordServerAuditEntry(GuildAuditLogModel, guildId, audit, operationId, options);
    await clearYoutubeErrors(GuildYoutubeErrorModel, guildId, options);
    await clearDeadLetters(GuildDeadLetterModel, guildId, options);
    if (PlayerCountWatchModel) await PlayerCountWatchModel.deleteMany({ guildId }, options);
    for (const approvals of approvalModels) {
      await approvals.updateMany(
        { guildId, status: { $in: ["pending", "approved"] } },
        { $set: { status: "cancelled" } },
        options
      );
    }
  });
}

export async function setAdminAlertChannel(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  channelId: string | null
): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    { $set: { adminAlertChannelId: channelId } },
    { upsert: true }
  );
}

export async function forgetAdminAlertChannel(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  channelId: string
): Promise<void> {
  await GuildModel.updateOne({ _id: guildId, adminAlertChannelId: channelId }, { $set: { adminAlertChannelId: null } });
}
