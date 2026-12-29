"use strict";

import { errorMessage } from "../../shared/errors.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GuildConfigWriteModelLike } from "../guild-config/guildConfigRepository.js";

type WriteOptions = Record<string, unknown>;

export async function beginPlayerCountActivation(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  channelId: string,
  activationId: string,
  options: WriteOptions
): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    {
      $set: {
        playerCountSubscribed: false,
        playerCountChannelId: channelId,
        playerCountInitializing: true,
        playerCountActivationId: activationId,
        playerCountGames: []
      },
      $unset: { playerCountLastError: "" }
    },
    { upsert: true, ...options }
  );
}

export function finishPlayerCountActivation(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  activationId: string | null,
  options?: WriteOptions
): Promise<WriteCounts> {
  return GuildModel.updateOne(
    { _id: guildId, playerCountActivationId: activationId, playerCountInitializing: true },
    {
      $set: { playerCountSubscribed: true, playerCountInitializing: false },
      $unset: { playerCountActivationId: "" }
    },
    options
  );
}

export function undoPlayerCountActivation(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  failed: { channelId: string; activationId: string; error: unknown },
  previousChannelId: string | null,
  options: WriteOptions
): Promise<WriteCounts> {
  return GuildModel.updateOne(
    { _id: guildId, playerCountActivationId: failed.activationId },
    {
      $set: {
        playerCountSubscribed: previousChannelId !== null,
        playerCountChannelId: previousChannelId,
        playerCountInitializing: false,
        playerCountLastError: { message: errorMessage(failed.error), channelId: failed.channelId, at: new Date() }
      },
      $unset: { playerCountActivationId: "" }
    },
    options
  );
}

export async function stopPlayerCountSubscription(GuildModel: GuildConfigWriteModelLike, guildId: string, options: WriteOptions): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    {
      $set: {
        playerCountSubscribed: false,
        playerCountChannelId: null,
        playerCountInitializing: false,
        playerCountGames: []
      },
      $unset: { playerCountActivationId: "" }
    },
    options
  );
}

export function stopPlayerCountAfterChannelLoss(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  channelId: string,
  message: string,
  options?: WriteOptions
): Promise<WriteCounts> {
  return GuildModel.updateOne(
    { _id: guildId, playerCountChannelId: channelId },
    {
      $set: {
        playerCountSubscribed: false,
        playerCountChannelId: null,
        playerCountInitializing: false,
        playerCountLastError: { message, channelId, at: new Date() }
      },
      $unset: { playerCountActivationId: "" }
    },
    options
  );
}
