"use strict";

import { idIfKnown } from "../../shared/knownIds.js";
import type {
  PlayerCountEndpoints,
  PlayerCountHistoryLeanDoc,
  PlayerCountHistoryModelLike,
  PlayerCountHistoryPoint,
  PlayerCountRecord,
  PlayerCountRecordModelLike,
  PlayerCountSnapshot,
  PlayerCountSnapshotModelLike
} from "./playerCountTypes.js";
import { validCount, validDate } from "./playerCountTypes.js";

interface PlayerCountQueryDeps {
  PlayerCountSnapshotModel: PlayerCountSnapshotModelLike;
  PlayerCountHistoryModel: PlayerCountHistoryModelLike;
  PlayerCountRecordModel: PlayerCountRecordModelLike;
}

const ENDPOINT_BATCH = 10;

function historyPoint(doc: PlayerCountHistoryLeanDoc): PlayerCountHistoryPoint | null {
  const fetchedAt = validDate(doc.fetchedAt);
  const playerCount = validCount(doc.playerCount);
  const appId = idIfKnown(doc.appId);
  if (!appId || !fetchedAt || playerCount === null) return null;
  return { appId, gameKey: idIfKnown(doc.gameKey) ?? appId, playerCount, fetchedAt };
}

export function createPlayerCountQueryService(deps: PlayerCountQueryDeps) {
  const { PlayerCountSnapshotModel, PlayerCountHistoryModel, PlayerCountRecordModel } = deps;

  async function readPlayerCountSnapshots(appIds: readonly (string | number)[]): Promise<Map<string, PlayerCountSnapshot>> {
    const ids = appIds.map(String).filter(Boolean);
    const snapshots = new Map<string, PlayerCountSnapshot>();
    if (!ids.length) return snapshots;
    const docs = await PlayerCountSnapshotModel.find({ _id: { $in: ids } }).lean();
    for (const doc of docs) {
      const fetchedAt = validDate(doc.fetchedAt);
      const playerCount = validCount(doc.playerCount);
      if (!fetchedAt || playerCount === null) continue;
      snapshots.set(String(doc._id), { appId: String(doc._id), gameKey: idIfKnown(doc.gameKey) ?? String(doc._id), playerCount, fetchedAt });
    }
    return snapshots;
  }

  async function readPlayerCountHistory(appIds: readonly (string | number)[], since: Date): Promise<PlayerCountHistoryPoint[]> {
    const ids = appIds.map(String).filter(Boolean);
    if (!ids.length || !Number.isFinite(since.getTime())) return [];
    const docs = await PlayerCountHistoryModel.find({ appId: { $in: ids }, fetchedAt: { $gte: since } }).sort({ fetchedAt: 1 }).lean();
    return docs.flatMap(doc => historyPoint(doc) ?? []);
  }

  async function readPlayerCountEndpoints(appIds: readonly (string | number)[], since: Date): Promise<Map<string, PlayerCountEndpoints>> {
    const ids = [...new Set(appIds.map(String).filter(Boolean))];
    const endpoints = new Map<string, PlayerCountEndpoints>();
    if (!ids.length || !Number.isFinite(since.getTime())) return endpoints;
    const edge = async (appId: string, direction: 1 | -1): Promise<PlayerCountHistoryPoint | null> => {
      const [doc] = await PlayerCountHistoryModel.find({ appId, fetchedAt: { $gte: since } }).sort({ fetchedAt: direction }).limit(1).lean();
      return doc ? historyPoint(doc) : null;
    };
    for (let start = 0; start < ids.length; start += ENDPOINT_BATCH) {
      await Promise.all(ids.slice(start, start + ENDPOINT_BATCH).map(async appId => {
        const [first, last] = await Promise.all([edge(appId, 1), edge(appId, -1)]);
        if (first && last && first.fetchedAt.getTime() < last.fetchedAt.getTime()) endpoints.set(appId, { first, last });
      }));
    }
    return endpoints;
  }

  async function readPlayerCountRecords(appIds: readonly (string | number)[]): Promise<Map<string, PlayerCountRecord>> {
    const ids = appIds.map(String).filter(Boolean);
    const records = new Map<string, PlayerCountRecord>();
    if (!ids.length) return records;
    const docs = await PlayerCountRecordModel.find({ _id: { $in: ids } }).lean();
    for (const doc of docs) {
      const reachedAt = validDate(doc.reachedAt);
      const playerCount = validCount(doc.playerCount);
      if (!reachedAt || playerCount === null) continue;
      records.set(String(doc._id), { appId: String(doc._id), gameKey: idIfKnown(doc.gameKey) ?? String(doc._id), playerCount, reachedAt });
    }
    return records;
  }

  return { readPlayerCountSnapshots, readPlayerCountHistory, readPlayerCountEndpoints, readPlayerCountRecords };
}
