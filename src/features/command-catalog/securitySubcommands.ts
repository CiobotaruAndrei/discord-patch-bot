import { memberOf } from "../../shared/unknownValues.js";

export const SECURITY_CHANNEL_SUBCOMMANDS = [
  "new-account-alert-channel", "threat-alert-channel", "permission-request-channel", "anti-raid-alert-channel", "ad-alert-channel", "warn-channel"
] as const;
export const SECURITY_SET_SUBCOMMANDS = [...SECURITY_CHANNEL_SUBCOMMANDS, "anti-raid-thresholds"] as const;
export const PROTECTION_SUBCOMMANDS = [
  "new-account-alerts", "threat-protection", "moderation-guard", "anti-raid", "anti-raid-dry-run", "ad-protection"
] as const;
export type ProtectionSubcommand = (typeof PROTECTION_SUBCOMMANDS)[number];

export function protectionSubcommandOf(value: string): ProtectionSubcommand | null {
  return memberOf(PROTECTION_SUBCOMMANDS, value);
}

export function isSecuritySetSubcommand(subcommand: string): boolean {
  return memberOf(SECURITY_SET_SUBCOMMANDS, subcommand) !== null;
}
