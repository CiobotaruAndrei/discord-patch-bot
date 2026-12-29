"use strict";

import type { SecurityChannel } from "../security-alerts/securityAlertChannel.js";
import type { ModerationGuildModel } from "../moderation/moderationModel.js";

export interface ChannelLockCleanupDeps {
  GuildModel: Pick<ModerationGuildModel, "updateOne">;
}

export function createChannelLockCleanupRuntime(deps: ChannelLockCleanupDeps) {
  async function handleChannelDelete(channel: SecurityChannel & { guild?: { id?: string } | null }): Promise<void> {
    const guildId = channel.guild?.id;
    if (!guildId || !channel.id) return;
    await deps.GuildModel.updateOne(
      { _id: guildId },
      {
        $pull: {
          lockedChannelIds: channel.id,
          lockedChannelPermissions: { channelId: channel.id }
        }
      }
    );
  }

  return { handleChannelDelete };
}
