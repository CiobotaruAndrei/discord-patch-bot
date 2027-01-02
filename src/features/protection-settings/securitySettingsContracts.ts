"use strict";

import type { LockedChannelPermissionState } from "../channel-lock/lockedChannelsRepository.js";

export type GuildSettingsLike = {
  newAccountAlertChannelId?: string | null;
  newAccountAlertsEnabled?: boolean;
  threatAlertChannelId?: string | null;
  threatProtectionEnabled?: boolean;
  permissionRequestChannelId?: string | null;
  moderationGuardEnabled?: boolean;
  antiRaidAlertChannelId?: string | null;
  antiRaidEnabled?: boolean;
  antiRaidDryRunEnabled?: boolean;
  antiRaidThresholds?: unknown;
  adAlertChannelId?: string | null;
  adProtectionEnabled?: boolean;
  lockedChannelIds?: string[];
  lockedChannelPermissions?: Array<{ channelId: string; sendMessages: LockedChannelPermissionState }>;
} | null;
