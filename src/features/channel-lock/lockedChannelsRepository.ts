"use strict";

import { REPEATABLE_WRITE } from "../../shared/repeatableWrite.js";
import type { GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";

export type LockedChannelPermissionState = "allow" | "deny" | "inherit";

export async function setLockedChannelPermissionState(
  GuildModel: GuildWriteModel,
  guildId: string,
  channelId: string,
  previous: LockedChannelPermissionState,
  locked: boolean
): Promise<WriteCounts> {
  const update = locked
    ? [{
      $set: {
        lockedChannelIds: { $setUnion: [{ $ifNull: ["$lockedChannelIds", []] }, [channelId]] },
        lockedChannelPermissions: {
          $concatArrays: [
            { $ifNull: ["$lockedChannelPermissions", []] },
            {
              $cond: [
                { $in: [channelId, { $ifNull: ["$lockedChannelPermissions.channelId", []] }] },
                [],
                [{ channelId, sendMessages: previous }]
              ]
            }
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
  return GuildModel.updateOne({ _id: guildId }, update, { upsert: true, ...REPEATABLE_WRITE });
}

export async function forgetLockedChannel(GuildModel: GuildWriteModel, guildId: string, channelId: string): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    { $pull: { lockedChannelIds: channelId, lockedChannelPermissions: { channelId } } }
  );
}
