"use strict";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";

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
  announcedAt?: Date | string;
  missedAnnouncement?: MissedRecordAnnouncement;
}

export interface MissedRecordAnnouncement {
  previousCount: number;
  guildIds: readonly string[] | null;
}

export interface PlayerCountSnapshotModelLike {
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
  find(filter: Record<string, unknown>): { lean(): Promise<PlayerCountSnapshotLeanDoc[]> };
}

export interface PlayerCountHistoryModelLike {
  create(doc: Record<string, unknown>): Promise<unknown>;
  find(filter: Record<string, unknown>): { sort(spec: Record<string, 1 | -1>): PlayerCountHistoryQuery };
}

export interface PlayerCountHistoryQuery {
  lean(): Promise<PlayerCountHistoryLeanDoc[]>;
  limit(count: number): { lean(): Promise<PlayerCountHistoryLeanDoc[]> };
}

export interface PlayerCountRecordModelLike {
  findById(id: string): { lean(): Promise<PlayerCountRecordLeanDoc | null> };
  find(filter: Record<string, unknown>): { lean(): Promise<PlayerCountRecordLeanDoc[]> };
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

export interface MilestoneGuildDoc {
  _id: string;
  playerCountChannelId?: string | null;
  enabledGames?: string[];
  playerCountSubscribed?: boolean;
  language?: string;
}

export interface GuildModelLike {
  find(filter: Record<string, unknown>): { lean(): Promise<MilestoneGuildDoc[]> };
  updateOne?(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
    options?: Record<string, unknown>
  ): Promise<WriteCounts>;
}

export interface SteamCurrentPlayersLike {
  appId: string;
  playerCount: number;
  success: boolean;
}

export type PlayerCountLogger = (level: string, context: string, message: string, meta?: unknown) => void;

export function validDate(value: Date | string | undefined): Date | null {
  if (value === undefined) return null;
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export function validCount(value: unknown): number | null {
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? Math.floor(count) : null;
}

