"use strict";

import { dateNow } from "../../shared/clock.js";
import type { BotLanguage } from "../../shared/language/botLanguage.js";
import type { NotificationMode } from "./notificationSettingsTypes.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import { guildField, guildPath, type GuildWriteModel } from "./guildDocumentWrites.js";
import { updatedDocument } from "../../shared/persistenceOutcome.js";

export interface GuildPreferences {
  notificationMode?: NotificationMode;
  language?: BotLanguage;
}

export type NotificationRoleField = "notificationRoleId" | "discountRoleId";
export type MessageTemplateField = "updateMessageTemplate" | "discountMessageTemplate" | "youtubeMessageTemplate";

export async function savePreferences(GuildModel: GuildWriteModel, guildId: string, preferences: GuildPreferences): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { ...preferences } }, { upsert: true });
}

export async function saveNotificationRole(
  GuildModel: GuildWriteModel,
  guildId: string,
  fields: readonly NotificationRoleField[],
  roleId: string
): Promise<void> {
  const roles: Partial<Record<NotificationRoleField, string>> = {};
  for (const field of fields) roles[field] = roleId;
  await GuildModel.updateOne({ _id: guildId }, { $set: roles }, { upsert: true });
}

export async function clearNotificationRole(GuildModel: GuildWriteModel, guildId: string, field: NotificationRoleField): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: guildField(field, null) }, { upsert: false });
}

export async function saveMessageTemplate(
  GuildModel: GuildWriteModel,
  guildId: string,
  field: MessageTemplateField,
  text: string | null
): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: guildField(field, text) }, { upsert: true });
}

export async function resetWatchlist(GuildModel: GuildWriteModel, guildId: string): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { enabledGames: [] } }, { upsert: true });
}

export async function addWatchlistGame(GuildModel: GuildWriteModel, guildId: string, gameKey: string): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $addToSet: { enabledGames: gameKey } }, { upsert: true });
}

export async function removeWatchlistGame(GuildModel: GuildWriteModel, guildId: string, gameKey: string | null): Promise<WriteCounts> {
  return GuildModel.updateOne({ _id: guildId }, { $pull: { enabledGames: gameKey } });
}

export async function setCommandSnooze(GuildModel: GuildWriteModel, guildId: string, key: string, until: Date): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: guildPath("commandSnoozes", key, until) }, { upsert: true });
}

export async function clearCommandSnooze(
  GuildModel: GuildWriteModel,
  guildId: string,
  key: string,
  now: Date = dateNow()
): Promise<boolean> {
  return updatedDocument(await GuildModel.updateOne({ _id: guildId, ...guildPath("commandSnoozes", key, { $gt: now }) }, { $unset: guildPath("commandSnoozes", key, "") }));
}

export async function setAdminAlertChannel(
  GuildModel: GuildWriteModel,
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
  GuildModel: GuildWriteModel,
  guildId: string,
  channelId: string
): Promise<void> {
  await GuildModel.updateOne({ _id: guildId, adminAlertChannelId: channelId }, { $set: { adminAlertChannelId: null } });
}
