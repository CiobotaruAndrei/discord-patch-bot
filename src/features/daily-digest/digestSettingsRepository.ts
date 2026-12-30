"use strict";

import { dateNow } from "../../shared/clock.js";
import { subscriptionFilterFor } from "../../shared/notificationKinds.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GuildWriteModel } from "../guild-config/guildDocumentWrites.js";

type WriteOptions = Record<string, unknown>;

interface DigestSchedule {
  channelId: string;
  hour: number;
  timezone: string;
  lastSentDay: string | null;
}

export async function enableDigest(GuildModel: GuildWriteModel, guildId: string, schedule: DigestSchedule, options: WriteOptions): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    {
      $set: {
        digestEnabled: true,
        digestChannelId: schedule.channelId,
        digestHour: schedule.hour,
        timezone: schedule.timezone,
        digestLastSentDay: schedule.lastSentDay
      },
      $unset: { digestLastError: "" }
    },
    { upsert: true, ...options }
  );
}

export async function disableDigest(GuildModel: GuildWriteModel, guildId: string, options: WriteOptions): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    { $set: { digestEnabled: false, digestChannelId: null, digestLastSentDay: null } },
    options
  );
}

export async function markDigestSent(GuildModel: GuildWriteModel, guildId: string, channelId: string, day: string): Promise<void> {
  await GuildModel.updateOne(subscriptionFilterFor({ kind: "digest", guildId, channelId }), { $set: { digestLastSentDay: day } });
}

export function stopDigestAfterChannelLoss(
  GuildModel: GuildWriteModel,
  guildId: string,
  channelId: string,
  message: string,
  options?: WriteOptions
): Promise<WriteCounts> {
  return GuildModel.updateOne(
    { _id: guildId, digestChannelId: channelId },
    { $set: { digestEnabled: false, digestChannelId: null, digestLastError: { message, channelId, at: dateNow() } } },
    options
  );
}
