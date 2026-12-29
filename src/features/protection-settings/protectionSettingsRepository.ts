"use strict";

interface ProtectionSettingsModel {
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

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
  await GuildModel.updateOne({ _id: guildId }, { $set: { [field]: channelId } }, { upsert: true });
}

export async function saveProtectionEnabled(GuildModel: ProtectionSettingsModel, guildId: string, field: ProtectionEnabledField, enabled: boolean): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { [field]: enabled } }, { upsert: true });
}

export async function saveAntiRaidThresholds(GuildModel: ProtectionSettingsModel, guildId: string, thresholds: object | null): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { antiRaidThresholds: thresholds } }, { upsert: true });
}
