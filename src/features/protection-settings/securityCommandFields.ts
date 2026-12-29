"use strict";

import { memberOf } from "../../shared/unknownValues.js";
import type { ProtectionChannelField, ProtectionEnabledField, SecurityChannelField } from "./protectionSettingsRepository.js";

const SECURITY_CHANNEL_SUBCOMMANDS = [
  "new-account-alert-channel", "threat-alert-channel", "permission-request-channel", "anti-raid-alert-channel", "ad-alert-channel", "warn-channel"
] as const;
export const SECURITY_SET_SUBCOMMANDS = [...SECURITY_CHANNEL_SUBCOMMANDS, "anti-raid-thresholds"] as const;
export const PROTECTION_SUBCOMMANDS = [
  "new-account-alerts", "threat-protection", "moderation-guard", "anti-raid", "anti-raid-dry-run", "ad-protection"
] as const;
export type ProtectionSubcommand = (typeof PROTECTION_SUBCOMMANDS)[number];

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

export function protectionSubcommandOf(value: string): ProtectionSubcommand | null {
  return memberOf(PROTECTION_SUBCOMMANDS, value);
}

export function securityChannelFieldOf(subcommand: string): SecurityChannelField | undefined {
  return CHANNEL_FIELD_BY_SUBCOMMAND.get(subcommand);
}

export function isSecuritySetSubcommand(subcommand: string): boolean {
  return memberOf(SECURITY_SET_SUBCOMMANDS, subcommand) !== null;
}
