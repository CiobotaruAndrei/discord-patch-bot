"use strict";

import type { CollectionDocument, CollectionFilter, CollectionSort, CollectionUpdate } from "../../shared/collectionQueries.js";
import type { GuildFindModel, GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import { numberFrom } from "../../shared/plainValues.js";
import { isRecord } from "../../shared/unknownValues.js";

export interface PlayerCountSnapshot {
  appId: string;
  gameKey: string;
  playerCount: number;
  fetchedAt: Date;
}

export interface PlayerCountHistoryPoint extends PlayerCountSnapshot {}

export interface PlayerCountEndpoints {
  first: PlayerCountHistoryPoint;
  last: PlayerCountHistoryPoint;
}

export interface PlayerCountRecord {
  appId: string;
  gameKey: string;
  playerCount: number;
  reachedAt: Date;
}

export interface PlayerCountSnapshotLeanDoc {
  _id: string;
  gameKey?: string;
  playerCount?: number;
  fetchedAt?: Date | string;
}

export interface PlayerCountHistoryLeanDoc {
  appId?: string;
  gameKey?: string;
  playerCount?: number;
  fetchedAt?: Date | string;
}

export interface PlayerCountRecordLeanDoc {
  _id: string;
  gameKey?: string;
  playerCount?: number;
  reachedAt?: Date | string;
  announcedAt?: Date | string | null;
  missedAnnouncement?: unknown;
}

export interface MissedRecordAnnouncement {
  previousCount: number;
  guildIds: readonly string[] | null;
}

export interface PlayerCountSnapshotModelLike {
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"playerCountSnapshots", Filter>, update: CollectionUpdate<"playerCountSnapshots", Update>, options?: Record<string, unknown>) => Promise<unknown>;
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"playerCountSnapshots", Filter>) => { lean: () => Promise<PlayerCountSnapshotLeanDoc[]> };
}

export interface PlayerCountHistoryModelLike {
  create: (doc: CollectionDocument<"playerCountHistory">) => Promise<unknown>;
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"playerCountHistory", Filter>) => { sort: (spec: CollectionSort<"playerCountHistory">) => PlayerCountHistoryQuery };
}

export interface PlayerCountHistoryQuery {
  lean: () => Promise<PlayerCountHistoryLeanDoc[]>;
  limit: (count: number) => { lean: () => Promise<PlayerCountHistoryLeanDoc[]> };
}

export interface PlayerCountRecordModelLike {
  findById: (id: string) => { lean: () => Promise<PlayerCountRecordLeanDoc | null> };
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"playerCountRecords", Filter>) => { lean: () => Promise<PlayerCountRecordLeanDoc[]> };
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"playerCountRecords", Filter>, update: CollectionUpdate<"playerCountRecords", Update>, options?: Record<string, unknown>) => Promise<unknown>;
}

export interface MilestoneGuildDoc {
  _id: string;
  playerCountChannelId?: string | null;
  enabledGames?: string[];
  playerCountSubscribed?: boolean;
  language?: string;
}

export type GuildModelLike = GuildFindModel<MilestoneGuildDoc> & Partial<GuildWriteModel>;

export interface SteamCurrentPlayersLike {
  appId: string;
  playerCount: number;
  success: boolean;
}

export function missedAnnouncementOf(value: unknown): MissedRecordAnnouncement | null {
  if (!isRecord(value) || typeof value.previousCount !== "number") return null;
  return { previousCount: value.previousCount, guildIds: Array.isArray(value.guildIds) ? value.guildIds.filter(id => typeof id === "string") : null };
}

export function validDate(value: Date | string | null | undefined): Date | null {
  if (value === undefined || value === null) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function validCount(value: unknown): number | null {
  const count = numberFrom(value);
  return Number.isFinite(count) && count >= 0 ? Math.floor(count) : null;
}

