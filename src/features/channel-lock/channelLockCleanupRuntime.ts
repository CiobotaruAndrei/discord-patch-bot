"use strict";

import type { SecurityChannel } from "../security-alerts/securityAlertChannel.js";
import type { GuildConfigWriteModelLike } from "../guild-config/guildConfigRepository.js";
import { forgetLockedChannel } from "./lockedChannelsRepository.js";

export interface ChannelLockCleanupDeps {
  GuildModel: GuildConfigWriteModelLike;
}

export function createChannelLockCleanupRuntime(deps: ChannelLockCleanupDeps) {
  async function handleChannelDelete(channel: SecurityChannel & { guild?: { id?: string } | null }): Promise<void> {
    const guildId = channel.guild?.id;
    if (!guildId || !channel.id) return;
    await forgetLockedChannel(deps.GuildModel, guildId, channel.id);
  }

  return { handleChannelDelete };
}
