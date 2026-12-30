"use strict";

import { dateNow } from "../../shared/clock.js";
import { errorMessage } from "../../shared/errors.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GuildWriteModel } from "../guild-config/guildDocumentWrites.js";

type WriteOptions = Record<string, unknown>;

export async function beginPlayerCountActivation(
  GuildModel: GuildWriteModel,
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
  GuildModel: GuildWriteModel,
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
  GuildModel: GuildWriteModel,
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
        playerCountLastError: { message: errorMessage(failed.error), channelId: failed.channelId, at: dateNow() }
      },
      $unset: { playerCountActivationId: "" }
    },
    options
  );
}

export async function stopPlayerCountSubscription(GuildModel: GuildWriteModel, guildId: string, options: WriteOptions): Promise<void> {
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
  GuildModel: GuildWriteModel,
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
        playerCountLastError: { message, channelId, at: dateNow() }
      },
      $unset: { playerCountActivationId: "" }
    },
    options
  );
}
