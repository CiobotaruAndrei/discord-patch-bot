"use strict";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { FutureReleaseGameEntry } from "../guild-config/gameListSettingsTypes.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import { updatedDocument } from "../../shared/persistenceOutcome.js";
import { isRecord } from "../../shared/unknownValues.js";

type MongoWriteResult = WriteCounts;

type GuildModelLike = {
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown> | Array<Record<string, unknown>>,
    options?: Record<string, unknown>
  ): Promise<MongoWriteResult>;
};

type FutureReleaseGuildModel = GuildModelLike & {
  findOneAndUpdate(
    filter: Record<string, unknown>,
    update: Record<string, unknown> | Array<Record<string, unknown>>,
    options?: Record<string, unknown>
  ): Promise<{ futureReleaseGames?: FutureReleaseGameEntry[] } | null>;
};

const MAX_FUTURE_RELEASE_GAMES = 20;

const PENDING_BASELINE = {
  baselineDone: false,
  notifiedThresholdDays: [],
  preorderSeen: false,
  observedPreorderPrice: null,
  stateRevision: 0,
  lastCheckedAt: null
};

export function restoredFutureReleaseActivation(snapshot: Record<string, unknown>, activationId: string): Record<string, unknown> | null {
  if (snapshot.futureReleaseSubscribed !== true || !snapshot.futureReleaseChannelId) return null;
  const games = Array.isArray(snapshot.futureReleaseGames) ? snapshot.futureReleaseGames.filter(isRecord) : [];
  return {
    futureReleaseGames: games.map(game => ({ ...game, ...PENDING_BASELINE })),
    futureReleaseInitializing: true,
    futureReleaseActivationId: activationId
  };
}

function buildFutureReleaseUpsertPipeline(
  record: FutureReleaseGameEntry,
  maxGames: number
): Array<Record<string, unknown>> {
  return [{
    $set: {
      futureReleaseGames: {
        $let: {
          vars: {
            kept: {
              $filter: {
                input: { $ifNull: ["$futureReleaseGames", []] },
                as: "game",
                cond: { $ne: ["$$game.gameName", { $literal: record.gameName }] }
              }
            }
          },
          in: {
            $cond: [
              { $lt: [{ $size: "$$kept" }, maxGames] },
              { $concatArrays: ["$$kept", [{ $literal: record }]] },
              "$$kept"
            ]
          }
        }
      }
    }
  }];
}

export async function saveFutureReleaseGame(
  GuildModel: FutureReleaseGuildModel,
  guildId: string,
  entry: Omit<FutureReleaseGameEntry, "addedAt">
): Promise<{ record: FutureReleaseGameEntry; saved: boolean }> {
  const record: FutureReleaseGameEntry = {
    ...entry,
    addedAt: new Date(),
    sourceAppId: "",
    ...PENDING_BASELINE
  };
  const updated = await GuildModel.findOneAndUpdate(
    { _id: guildId },
    buildFutureReleaseUpsertPipeline(record, MAX_FUTURE_RELEASE_GAMES),
    { upsert: true, returnDocument: "after" }
  );
  const games = Array.isArray(updated?.futureReleaseGames) ? updated.futureReleaseGames : [];
  const saved = games.some(game => game.gameName === record.gameName);
  return { record, saved };
}

export function listFutureReleaseGames(settings: GuildSettings | null): FutureReleaseGameEntry[] {
  const entries = Array.isArray(settings?.futureReleaseGames) ? settings.futureReleaseGames : [];
  return [...entries].sort((a, b) => String(a.gameName).localeCompare(String(b.gameName)));
}

export async function deleteFutureReleaseGame(GuildModel: GuildModelLike, guildId: string, gameName: string): Promise<boolean> {
  const normalized = gameName.trim().toLowerCase();
  const result = await GuildModel.updateOne(
    { _id: guildId },
    { $pull: { futureReleaseGames: { gameName: normalized } } }
  );
  return updatedDocument(result);
}

export async function startFutureReleaseNotifications(
  GuildModel: GuildModelLike,
  guildId: string,
  channelId: string,
  activationId: string
): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, [{
    $set: {
      futureReleaseSubscribed: true,
      futureReleaseChannelId: channelId,
      futureReleaseInitializing: true,
      futureReleaseActivationId: activationId,
      futureReleaseLastError: { message: "", channelId: null, at: null },
      futureReleaseGames: {
        $map: {
          input: { $ifNull: ["$futureReleaseGames", []] },
          as: "game",
          in: {
            $mergeObjects: ["$$game", PENDING_BASELINE]
          }
        }
      }
    }
  }], { upsert: true });
}

export async function stopFutureReleaseNotifications(GuildModel: GuildModelLike, guildId: string): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    {
      $set: {
        futureReleaseSubscribed: false,
        futureReleaseChannelId: null,
        futureReleaseInitializing: false
      },
      $unset: { futureReleaseActivationId: "" }
    }
  );
}

export function stopFutureReleaseAfterChannelLoss(
  GuildModel: GuildModelLike,
  guildId: string,
  channelId: string,
  message: string,
  options?: Record<string, unknown>
): Promise<MongoWriteResult> {
  return GuildModel.updateOne(
    { _id: guildId, futureReleaseChannelId: channelId },
    {
      $set: {
        futureReleaseSubscribed: false,
        futureReleaseChannelId: null,
        futureReleaseInitializing: false,
        futureReleaseLastError: { message, channelId, at: new Date() }
      },
      $unset: { futureReleaseActivationId: "" }
    },
    options
  );
}

interface FutureReleaseStateUpdate {
  baselineDone: boolean;
  notifiedThresholdDays: number[];
  preorderSeen: boolean;
  observedPreorderPrice: string | null;
  sourceAppId?: string;
  releaseDate?: string | null;
  preorderPrice?: string | null;
}

function literalOr(value: string | null | undefined, existingField: string): string | { $literal: string } {
  return typeof value === "string" ? { $literal: value } : existingField;
}

export async function persistFutureReleaseState(
  GuildModel: GuildModelLike,
  guildId: string,
  activationId: string,
  gameName: string,
  state: FutureReleaseStateUpdate,
  checkedAt: Date
): Promise<boolean> {
  const result = await GuildModel.updateOne(
    {
      _id: guildId,
      futureReleaseSubscribed: true,
      futureReleaseActivationId: activationId,
      "futureReleaseGames.gameName": gameName
    },
    [{
      $set: {
        futureReleaseGames: {
          $map: {
            input: { $ifNull: ["$futureReleaseGames", []] },
            as: "game",
            in: {
              $cond: [
                { $eq: ["$$game.gameName", { $literal: gameName }] },
                {
                  $mergeObjects: ["$$game", {
                    baselineDone: state.baselineDone,
                    notifiedThresholdDays: state.notifiedThresholdDays,
                    preorderSeen: state.preorderSeen,
                    observedPreorderPrice: { $literal: state.observedPreorderPrice },
                    sourceAppId: literalOr(state.sourceAppId, "$$game.sourceAppId"),
                    releaseDate: literalOr(state.releaseDate, "$$game.releaseDate"),
                    preorderPrice: { $literal: state.preorderPrice ?? "" },
                    stateRevision: { $add: [{ $ifNull: ["$$game.stateRevision", 0] }, 1] },
                    lastCheckedAt: checkedAt
                  }]
                },
                "$$game"
              ]
            }
          }
        }
      }
    }]
  );
  return updatedDocument(result);
}

interface FutureReleaseDeliveryTarget {
  guildId: string;
  activationId: string;
  channelId: string;
  gameName: string;
}

export async function canDeliverFutureRelease(
  GuildModel: { exists(filter: Record<string, unknown>): PromiseLike<unknown> },
  target: FutureReleaseDeliveryTarget
): Promise<boolean> {
  return Boolean(await GuildModel.exists({
    _id: target.guildId,
    futureReleaseSubscribed: true,
    futureReleaseActivationId: target.activationId,
    futureReleaseChannelId: target.channelId,
    "futureReleaseGames.gameName": target.gameName
  }));
}

export async function finishFutureReleaseInitialization(
  GuildModel: GuildModelLike,
  guildId: string,
  activationId: string
): Promise<boolean> {
  const result = await GuildModel.updateOne(
    {
      _id: guildId,
      futureReleaseSubscribed: true,
      futureReleaseInitializing: true,
      futureReleaseActivationId: activationId
    },
    { $set: { futureReleaseInitializing: false } }
  );
  return updatedDocument(result);
}
