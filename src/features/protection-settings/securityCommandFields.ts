"use strict";

import type { ProtectionSubcommand, SECURITY_CHANNEL_SUBCOMMANDS } from "../command-catalog/securitySubcommands.js";
import type { ProtectionChannelField, ProtectionEnabledField, SecurityChannelField } from "./protectionSettingsRepository.js";

export const SET_CHANNEL_FIELDS = {
  "new-account-alert-channel": "newAccountAlertChannelId",
  "threat-alert-channel": "threatAlertChannelId",
  "permission-request-channel": "permissionRequestChannelId",
  "anti-raid-alert-channel": "antiRaidAlertChannelId",
  "ad-alert-channel": "adAlertChannelId",
  "warn-channel": "warningChannelId"
} as const satisfies Record<(typeof SECURITY_CHANNEL_SUBCOMMANDS)[number], SecurityChannelField>;

export const START_STOP_TOGGLE_FIELDS = {
  "new-account-alerts": { channel: "newAccountAlertChannelId", enabled: "newAccountAlertsEnabled" },
  "threat-protection": { channel: "threatAlertChannelId", enabled: "threatProtectionEnabled" },
  "moderation-guard": { channel: "permissionRequestChannelId", enabled: "moderationGuardEnabled" },
  "anti-raid": { channel: "antiRaidAlertChannelId", enabled: "antiRaidEnabled" },
  "anti-raid-dry-run": { channel: "antiRaidAlertChannelId", enabled: "antiRaidDryRunEnabled" },
  "ad-protection": { channel: "adAlertChannelId", enabled: "adProtectionEnabled" }
} as const satisfies Record<ProtectionSubcommand, { channel: ProtectionChannelField; enabled: ProtectionEnabledField }>;

const CHANNEL_FIELD_BY_SUBCOMMAND = new Map<string, SecurityChannelField>(Object.entries(SET_CHANNEL_FIELDS));

export function securityChannelFieldOf(subcommand: string): SecurityChannelField | undefined {
  return CHANNEL_FIELD_BY_SUBCOMMAND.get(subcommand);
}

export function channelSettingOf(protection: string): string {
  const field = Object.entries(START_STOP_TOGGLE_FIELDS).find(([name]) => name === protection)?.[1].channel;
  return Object.entries(SET_CHANNEL_FIELDS).find(([, stored]) => stored === field)?.[0] ?? "";
}
