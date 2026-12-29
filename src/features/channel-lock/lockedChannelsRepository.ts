"use strict";

import type { GuildConfigWriteModelLike, GuildConfigWriteResult } from "../guild-config/guildConfigRepository.js";

export type LockedChannelPermissionState = "allow" | "deny" | "inherit";

export async function setLockedChannelPermissionState(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  channelId: string,
  previous: LockedChannelPermissionState,
  locked: boolean
): Promise<GuildConfigWriteResult> {
  const update = locked
    ? [{
      $set: {
        lockedChannelIds: { $setUnion: [{ $ifNull: ["$lockedChannelIds", []] }, [channelId]] },
        lockedChannelPermissions: {
          $concatArrays: [
            {
              $filter: {
                input: { $ifNull: ["$lockedChannelPermissions", []] },
                as: "entry",
                cond: { $ne: ["$$entry.channelId", channelId] }
              }
            },
            [{ channelId, sendMessages: previous }]
          ]
        }
      }
    }]
    : [{
      $set: {
        lockedChannelIds: {
          $filter: {
            input: { $ifNull: ["$lockedChannelIds", []] },
            as: "lockedChannelId",
            cond: { $ne: ["$$lockedChannelId", channelId] }
          }
        },
        lockedChannelPermissions: {
          $filter: {
            input: { $ifNull: ["$lockedChannelPermissions", []] },
            as: "entry",
            cond: { $ne: ["$$entry.channelId", channelId] }
          }
        }
      }
    }];
  return GuildModel.updateOne({ _id: guildId }, update, { upsert: true });
}

export async function forgetLockedChannel(GuildModel: GuildConfigWriteModelLike, guildId: string, channelId: string): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    { $pull: { lockedChannelIds: channelId, lockedChannelPermissions: { channelId } } }
  );
}
