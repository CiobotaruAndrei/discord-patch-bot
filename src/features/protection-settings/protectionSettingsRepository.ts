"use strict";

import { guildField, type GuildWriteModel } from "../guild-config/guildDocumentWrites.js";

type ProtectionSettingsModel = GuildWriteModel<unknown>;

export type ProtectionChannelField =
  | "newAccountAlertChannelId"
  | "threatAlertChannelId"
  | "permissionRequestChannelId"
  | "antiRaidAlertChannelId"
  | "adAlertChannelId";

export type SecurityChannelField = ProtectionChannelField | "warningChannelId";

export type ProtectionEnabledField =
  | "newAccountAlertsEnabled"
  | "threatProtectionEnabled"
  | "moderationGuardEnabled"
  | "antiRaidEnabled"
  | "antiRaidDryRunEnabled"
  | "adProtectionEnabled";

export async function saveSecurityChannel(GuildModel: ProtectionSettingsModel, guildId: string, field: SecurityChannelField, channelId: string): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: guildField(field, channelId) }, { upsert: true });
}

export async function saveProtectionEnabled(GuildModel: ProtectionSettingsModel, guildId: string, field: ProtectionEnabledField, enabled: boolean): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: guildField(field, enabled) }, { upsert: true });
}

export async function saveAntiRaidThresholds(GuildModel: ProtectionSettingsModel, guildId: string, thresholds: object | null): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { antiRaidThresholds: thresholds && { ...thresholds } } }, { upsert: true });
}
