type MongoFilter = Record<string, unknown>;
type MongoUpdate = Record<string, unknown>;type MongoQueryOptions = Record<string, unknown>;
type WithMongoRetry = <T>(fn: () => Promise<T>, opts?: { label?: string; retries?: number }) => Promise<T>;
type Logger = (level: string, context: string, message: string, meta?: unknown) => void;

import type { NotificationKind } from "./notificationKinds.js";

type ReplayKind = NotificationKind;

interface ReplayHistoryEntry {
  kind: ReplayKind;
  gameKey?: string;
  title?: string;
  link?: string;
  itemId?: string;
}

interface ReplayPayloadInput {
  guildId: string;
  kind: ReplayKind;
  channelId: string;
  payload: unknown;
  dedupeKey?: string;
  recoveryVerify?: boolean;
  reason: string;
  itemId?: string;
  history?: ReplayHistoryEntry[];
}
interface ReplayModelLike {
  create(doc: Record<string, unknown>): Promise<unknown>;
  updateOne(filter: MongoFilter, update: MongoUpdate, opts?: MongoQueryOptions): Promise<unknown>;
}

export interface DeadLetterReplayRepositoryDeps {
  NotificationDeadLetterReplayModel: ReplayModelLike;
  withMongoRetry: WithMongoRetry;
  logger: Logger;
}

export interface DeadLetterReplayRepository {
  recordPayload(input: ReplayPayloadInput, options?: { throwOnError?: boolean }): Promise<void>;
}

const NON_REPLAYABLE_REASONS = new Set(["delivered-marksent-failed"]);
export function isReplayableReason(reason: string): boolean {
  return Boolean(reason) && !NON_REPLAYABLE_REASONS.has(reason);
}
export function createDeadLetterReplayRepository(deps: DeadLetterReplayRepositoryDeps): DeadLetterReplayRepository {
  const { NotificationDeadLetterReplayModel, withMongoRetry, logger } = deps;

  async function recordPayload(input: ReplayPayloadInput, options?: { throwOnError?: boolean }): Promise<void> {
    if (!isReplayableReason(input.reason)) return;
    if (input.payload === undefined || input.payload === null) return;
    if (!input.channelId) return;
    const dedupeKey = input.dedupeKey || "";
    const fields = {
      guildId: input.guildId,
      kind: input.kind,
      channelId: input.channelId,
      payload: input.payload,
      dedupeKey,
      recoveryVerify: input.recoveryVerify === true,
      reason: input.reason,
      itemId: input.itemId || "",
      history: Array.isArray(input.history) ? input.history : []
    };
    const now = new Date();
    try {
      if (dedupeKey) {
        await withMongoRetry(() => NotificationDeadLetterReplayModel.updateOne(
          { guildId: input.guildId, dedupeKey },
          { $set: { ...fields, updatedAt: now }, $setOnInsert: { createdAt: now } },
          { upsert: true }
        ), { label: "deadLetterReplay:record", retries: 1 });
      } else {
        await withMongoRetry(() => NotificationDeadLetterReplayModel.create({ ...fields, createdAt: now, updatedAt: now }), { label: "deadLetterReplay:record", retries: 1 });
      }
    } catch (err) {
      logger("WARN", "OUTBOX", "Nu am putut salva payload-ul pentru replay dead-letter (best-effort)", err);
      if (options?.throwOnError) throw err;
    }
  }

  return { recordPayload };
}
