"use strict";

import type { CurrencyCode } from "../../shared/currencyTypes.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { ServerAuditLogEntry } from "../admin-records/adminRecordsTypes.js";
import { recordServerAuditEntry, type GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import { updatedDocument } from "../../shared/persistenceOutcome.js";
import { buildResetConfiguration } from "./guildConfigDefaults.js";
import { clearYoutubeErrors, type YoutubeErrorModelLike } from "../youtube/youtubeErrorsRepository.js";
import { clearDeadLetters, type DeadLetterModelLike } from "../notifications/deadLetterRepository.js";
import { sequentialRunner, type TransactionRunner } from "../../shared/transactionPort.js";

export type GuildConfigWriteResult = WriteCounts;
export type LockedChannelPermissionState = "allow" | "deny" | "inherit";

export interface GuildConfigWriteModelLike {
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown> | Record<string, unknown>[],
    options?: Record<string, unknown>
  ): Promise<GuildConfigWriteResult>;
}

export async function applyGuildConfigUpdate(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  set: Record<string, unknown>,
  options?: { upsert?: boolean }
): Promise<GuildConfigWriteResult> {
  return GuildModel.updateOne({ _id: guildId }, { $set: set }, { upsert: options?.upsert ?? true });
}

export async function addWatchlistGame(GuildModel: GuildConfigWriteModelLike, guildId: string, gameKey: string): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $addToSet: { enabledGames: gameKey } }, { upsert: true });
}

export async function removeWatchlistGame(GuildModel: GuildConfigWriteModelLike, guildId: string, gameKey: string | null): Promise<GuildConfigWriteResult> {
  return GuildModel.updateOne({ _id: guildId }, { $pull: { enabledGames: gameKey } });
}

export async function setCommandSnooze(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  key: string,
  until: Date,
  previousKeys: readonly string[] = []
): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, {
    $set: { [`commandSnoozes.${key}`]: until },
    ...(previousKeys.length ? { $unset: Object.fromEntries(previousKeys.map(previous => [`commandSnoozes.${previous}`, ""])) } : {})
  }, { upsert: true });
}

export async function clearCommandSnooze(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  keys: readonly string[],
  now: Date = new Date()
): Promise<boolean> {
  const results = await Promise.all(keys.map(key => {
    const field = `commandSnoozes.${key}`;
    return GuildModel.updateOne({ _id: guildId, [field]: { $gt: now } }, { $unset: { [field]: "" } });
  }));
  return results.some(updatedDocument);
}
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

export interface ApprovalCancellationModel {
  updateMany(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

interface GuildRecordsCleanup {
  deleteMany(filter: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

export async function resetGuildConfigurationWithAudit(
  GuildModel: GuildConfigWriteModelLike,
  GuildAuditLogModel: Pick<GuildAuditLogModelLike, "create" | "updateOne">,
  GuildYoutubeErrorModel: Pick<YoutubeErrorModelLike, "deleteMany">,
  GuildDeadLetterModel: Pick<DeadLetterModelLike, "deleteMany">,
  guildId: string,
  defaultCurrency: CurrencyCode,
  audit: Omit<ServerAuditLogEntry, "serverId" | "at">,
  operationId: string,
  runner?: TransactionRunner,
  PlayerCountWatchModel?: GuildRecordsCleanup,
  approvalModels: readonly ApprovalCancellationModel[] = []
): Promise<void> {
  const run = runner ?? sequentialRunner;
  await run.atomic("reset-config", async session => {
    const options = session ? { session } : undefined;
    await GuildModel.updateOne(
      { _id: guildId },
      { $set: buildResetConfiguration(defaultCurrency) },
      { upsert: true, ...(options ?? {}) }
    );
    await recordServerAuditEntry(GuildAuditLogModel, guildId, audit, operationId, options);
    await clearYoutubeErrors(GuildYoutubeErrorModel, guildId, options);
    await clearDeadLetters(GuildDeadLetterModel, guildId, options);
    if (PlayerCountWatchModel) await PlayerCountWatchModel.deleteMany({ guildId }, options);
    for (const approvals of approvalModels) {
      await approvals.updateMany(
        { guildId, status: { $in: ["pending", "approved"] } },
        { $set: { status: "cancelled" } },
        options
      );
    }
  });
}

export async function setAdminAlertChannel(
  GuildModel: GuildConfigWriteModelLike,
  guildId: string,
  channelId: string | null
): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    { $set: { adminAlertChannelId: channelId } },
    { upsert: true }
  );
}
