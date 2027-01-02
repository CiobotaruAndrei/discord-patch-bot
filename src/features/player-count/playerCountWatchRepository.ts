"use strict";

import type { CollectionDocument, CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import { createdDocument, updatedDocument } from "../../shared/persistenceOutcome.js";

import { isDuplicateKeyError } from "../../shared/errors.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";

export interface PlayerCountWatchRecord {
  guildId: string;
  gameKey: string;
  appId: string;
  playerCount: number;
  fetchedAt: Date;
  lastNotifiedAt?: Date | null;
  lastDirection?: "up" | "down" | null;
}

export interface PlayerCountWatchModelLike {
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildPlayerCountWatch", Filter>) => { lean: () => Promise<PlayerCountWatchRecord[]> };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(
    filter: CollectionFilter<"guildPlayerCountWatch", Filter>,
    update: CollectionUpdate<"guildPlayerCountWatch", Update>,
    options?: Record<string, unknown>
  ) => Promise<WriteCounts | null | undefined>;
}

export interface PlayerCountWatchCleanupModel {
  deleteMany: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildPlayerCountWatch", Filter>) => Promise<unknown>;
}

export async function forgetGuildPlayerCounts(model: PlayerCountWatchCleanupModel, guildId: string): Promise<void> {
  await model.deleteMany({ guildId });
}

interface ClaimedWatchUpdate {
  playerCount: number;
  fetchedAt: Date;
  appId: string;
  notifiedDirection?: "up" | "down" | null;
}

export function createPlayerCountWatchRepository(model: PlayerCountWatchModelLike) {
  async function listForGuilds(guildIds: readonly string[], gameKey: string): Promise<Map<string, PlayerCountWatchRecord>> {
    const byGuild = new Map<string, PlayerCountWatchRecord>();
    if (guildIds.length === 0) return byGuild;
    for (const record of await model.find({ guildId: { $in: [...guildIds] }, gameKey }).lean()) {
      byGuild.set(record.guildId, record);
    }
    return byGuild;
  }

  async function startWatching(record: PlayerCountWatchRecord): Promise<boolean> {
    const result = await model.updateOne(
      { guildId: record.guildId, gameKey: record.gameKey },
      {
        $setOnInsert: {
          guildId: record.guildId,
          gameKey: record.gameKey,
          appId: record.appId,
          playerCount: record.playerCount,
          fetchedAt: record.fetchedAt,
          lastNotifiedAt: null,
          lastDirection: null
        }
      },
      { upsert: true }
    );
    return createdDocument(result);
  }

  async function seedMeasurement(record: PlayerCountWatchRecord): Promise<boolean> {
    const { guildId, gameKey, appId, playerCount, fetchedAt } = record;
    try {
      await model.updateOne(
        { guildId, gameKey, fetchedAt: { $lt: fetchedAt } },
        { $set: { appId, playerCount, fetchedAt, lastNotifiedAt: null, lastDirection: null } },
        { upsert: true }
      );
      return true;
    } catch (error: unknown) {
      if (isDuplicateKeyError(error)) return false;
      throw error;
    }
  }

  async function claimObservation(
    guildId: string,
    gameKey: string,
    previous: { playerCount: number; fetchedAt: Date },
    next: ClaimedWatchUpdate
  ): Promise<boolean> {
    const set: CollectionDocument<"guildPlayerCountWatch"> = {
      appId: next.appId,
      playerCount: next.playerCount,
      fetchedAt: next.fetchedAt
    };
    if (next.notifiedDirection) {
      set.lastNotifiedAt = next.fetchedAt;
      set.lastDirection = next.notifiedDirection;
    }
    const result = await model.updateOne(
      { guildId, gameKey, playerCount: previous.playerCount, fetchedAt: previous.fetchedAt },
      { $set: set }
    );
    return updatedDocument(result);
  }

  async function releaseObservation(previous: PlayerCountWatchRecord, claimed: { playerCount: number; fetchedAt: Date }): Promise<boolean> {
    const { guildId, gameKey, playerCount, fetchedAt } = previous;
    const result = await model.updateOne(
      { guildId, gameKey, playerCount: claimed.playerCount, fetchedAt: claimed.fetchedAt },
      { $set: { playerCount, fetchedAt, lastNotifiedAt: previous.lastNotifiedAt ?? null, lastDirection: previous.lastDirection ?? null } }
    );
    return updatedDocument(result);
  }

  return { listForGuilds, startWatching, seedMeasurement, claimObservation, releaseObservation };
}
