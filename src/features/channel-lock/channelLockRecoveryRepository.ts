"use strict";

import type { CollectionFilter, CollectionProjection, CollectionSort, CollectionUpdate } from "../../shared/collectionQueries.js";
import { type FailureLog } from "../../shared/failureLog.js";
import { timeNow } from "../../shared/clock.js";
import type { LockedChannelPermissionState } from "./lockedChannelsRepository.js";

export type ChannelLockCommand = "lock-channel" | "unlock-channel";

export interface ChannelLockRecoveryRecord {
  _id: string;
  guildId: string;
  channelId: string;
  command: ChannelLockCommand;
  previousState: LockedChannelPermissionState;
  divergedState: LockedChannelPermissionState;
  desiredState: LockedChannelPermissionState;
  desiredLocked: boolean;
  attempts?: number;
  lastError?: string | null;
  createdAt?: Date | null;
}

export interface ChannelLockRecoveryModelLike {
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(
    filter: CollectionFilter<"channelLockRecoveries", Filter>,
    update: CollectionUpdate<"channelLockRecoveries", Update>,
    options?: Record<string, boolean>
  ) => Promise<{ modifiedCount?: number; upsertedCount?: number }>;
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"channelLockRecoveries", Filter>, projection?: CollectionProjection<"channelLockRecoveries"> | null, options?: Record<string, unknown>) => {
    sort: (order: CollectionSort<"channelLockRecoveries">) => { limit: (count: number) => { lean: () => Promise<ChannelLockRecoveryRecord[]> } };
  };
  deleteOne: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"channelLockRecoveries", Filter>) => Promise<{ deletedCount?: number }>;
  countDocuments: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"channelLockRecoveries", Filter>) => Promise<number>;
}

const RECOVERY_RETENTION_MS = 30 * 86_400_000;

interface ChannelLockDivergence {
  guildId: string;
  channelId: string;
  command: ChannelLockCommand;
  previousState: LockedChannelPermissionState;
  divergedState: LockedChannelPermissionState;
  desiredState: LockedChannelPermissionState;
  desiredLocked: boolean;
}

export async function recordChannelLockDivergence(
  model: Pick<ChannelLockRecoveryModelLike, "updateOne">,
  failures: FailureLog,
  divergence: ChannelLockDivergence,
  now: () => number = timeNow
): Promise<boolean> {
  try {
    await model.updateOne(
      { _id: `${divergence.guildId}:${divergence.channelId}` },
      {
        $set: {
          guildId: divergence.guildId,
          channelId: divergence.channelId,
          command: divergence.command,
          previousState: divergence.previousState,
          divergedState: divergence.divergedState,
          desiredState: divergence.desiredState,
          desiredLocked: divergence.desiredLocked,
          expiresAt: new Date(now() + RECOVERY_RETENTION_MS)
        },
        $setOnInsert: { createdAt: new Date(now()), attempts: 0, lastError: null }
      },
      { upsert: true }
    );
    return true;
  } catch (error: unknown) {
    failures.note("recordChannelLockDivergence", error, divergence.guildId);
    return false;
  }
}

export async function readChannelLockRecovery(
  model: Pick<ChannelLockRecoveryModelLike, "find">,
  guildId: string,
  channelId: string
): Promise<ChannelLockRecoveryRecord | null> {
  return (await model.find({ _id: `${guildId}:${channelId}` }).sort({ createdAt: 1 }).limit(1).lean())[0] ?? null;
}

export async function listChannelLockRecoveries(
  model: Pick<ChannelLockRecoveryModelLike, "find">,
  failures: FailureLog,
  limit = 25
): Promise<ChannelLockRecoveryRecord[]> {
  try {
    return await model.find({}).sort({ attempts: 1, createdAt: 1 }).limit(limit).lean();
  } catch (error: unknown) {
    failures.note("listChannelLockRecoveries", error);
    return [];
  }
}

export async function countChannelLockRecoveries(
  model: Pick<ChannelLockRecoveryModelLike, "countDocuments">,
  failures: FailureLog,
  guildId: string
): Promise<number> {
  try {
    return await model.countDocuments({ guildId });
  } catch (error: unknown) {
    failures.note("countChannelLockRecoveries", error, guildId);
    return -1;
  }
}

export async function closeChannelLockRecovery(
  model: Pick<ChannelLockRecoveryModelLike, "deleteOne">,
  failures: FailureLog,
  guildId: string,
  channelId: string
): Promise<boolean> {
  try {
    const result = await model.deleteOne({ _id: `${guildId}:${channelId}` });
    return (result.deletedCount ?? 0) > 0;
  } catch (error: unknown) {
    failures.note("closeChannelLockRecovery", error, guildId);
    return false;
  }
}

export async function recordChannelLockRecoveryAttempt(
  model: Pick<ChannelLockRecoveryModelLike, "updateOne">,
  failures: FailureLog,
  guildId: string,
  channelId: string,
  reason: string
): Promise<void> {
  try {
    await model.updateOne({ _id: `${guildId}:${channelId}` }, { $inc: { attempts: 1 }, $set: { lastError: reason } });
  } catch (error: unknown) {
    failures.note("recordChannelLockRecoveryAttempt", error, guildId);
  }
}
