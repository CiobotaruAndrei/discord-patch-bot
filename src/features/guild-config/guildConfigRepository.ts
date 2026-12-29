"use strict";

import type { BotLanguage } from "../../shared/language/botLanguage.js";
import type { NotificationMode } from "./notificationSettingsTypes.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import { updatedDocument } from "../../shared/persistenceOutcome.js";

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
