"use strict";

import { tr } from "../../shared/language/botLanguage.js";

interface ChannelSettingsLike {
  antiRaidAlertChannelId?: string | null;
  permissionRequestChannelId?: string | null;
  newAccountAlertChannelId?: string | null;
  threatAlertChannelId?: string | null;
  adAlertChannelId?: string | null;
}

export const PROTECTION_CHANNEL_FIELDS: Readonly<Record<string, readonly (keyof ChannelSettingsLike)[]>> = {
  "new-account-alerts": ["newAccountAlertChannelId"],
  "threat-protection": ["threatAlertChannelId"],
  "moderation-guard": ["permissionRequestChannelId"],
  "anti-raid": ["antiRaidAlertChannelId", "permissionRequestChannelId"],
  "anti-raid-dry-run": ["antiRaidAlertChannelId", "permissionRequestChannelId"],
  "ad-protection": ["adAlertChannelId"]
};

function channelFieldsFor(protectionKey: string): readonly (keyof ChannelSettingsLike)[] {
  return PROTECTION_CHANNEL_FIELDS[protectionKey] ?? [];
}

export function resolveProtectionChannel(
  protectionKey: string,
  settings: ChannelSettingsLike | null | undefined
): string | null {
  for (const field of channelFieldsFor(protectionKey)) {
    const value = settings?.[field];
    if (typeof value === "string" && value) return value;
  }
  return null;
}

function usesFallbackChannel(
  protectionKey: string,
  settings: ChannelSettingsLike | null | undefined
): boolean {
  const fields = channelFieldsFor(protectionKey);
  const [own, fallback] = fields;
  if (own === undefined || fallback === undefined) return false;
  const primary = settings?.[own];
  return !(typeof primary === "string" && primary) && resolveProtectionChannel(protectionKey, settings) !== null;
}

export function describeChannelSource(protectionKey: string, settings: ChannelSettingsLike | null | undefined): string | null {
  if (!usesFallbackChannel(protectionKey, settings)) return null;
  return tr`foloseste canalul de cereri de securitate, fiindca nu are unul dedicat`;
}
