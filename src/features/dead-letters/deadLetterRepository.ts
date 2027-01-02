"use strict";

import type { CollectionFilter, CollectionSort } from "../../shared/collectionQueries.js";
import { NOTIFICATION_DEAD_LETTER_LIMIT, type DeadLetterEntry } from "./deadLetter.js";
import type { DeadLetterKind } from "../../shared/notificationKinds.js";

export interface GuildDeadLetterRecord {
  _id?: unknown;
  guildId: string;
  kind?: DeadLetterKind;
  itemId?: string;
  title?: string;
  channelId?: string;
  dedupeKey?: string;
  reason?: string;
  attempts?: number;
  failedAt?: Date | string;
}

interface DeadLetterQueryLike {
  sort: (spec: CollectionSort<"guildDeadLetters">) => DeadLetterQueryLike;
  skip: (count: number) => DeadLetterQueryLike;
  limit: (count: number) => DeadLetterQueryLike;
  lean: () => Promise<GuildDeadLetterRecord[]>;
}

export interface DeadLetterModelLike {
  insertMany: (docs: GuildDeadLetterRecord[], options?: Record<string, unknown>) => Promise<unknown>;
  deleteMany: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildDeadLetters", Filter>, options?: Record<string, unknown>) => Promise<{ deletedCount?: number }>;
  countDocuments: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildDeadLetters", Filter>) => Promise<number>;
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildDeadLetters", Filter>) => DeadLetterQueryLike;
}
export async function recordDeadLetters(
  model: Pick<DeadLetterModelLike, "insertMany" | "find" | "deleteMany">,
  guildId: string,
  entries: DeadLetterEntry[]
): Promise<void> {
  if (!entries.length) return;
  await model.insertMany(entries.map(entry => ({ guildId, ...entry })), { ordered: false });
  const overflow = await model.find({ guildId }).sort({ failedAt: -1 }).skip(NOTIFICATION_DEAD_LETTER_LIMIT).limit(NOTIFICATION_DEAD_LETTER_LIMIT).lean();
  if (overflow.length > 0) {
    await model.deleteMany({ _id: { $in: overflow.map(doc => doc._id) } });
  }
}
export async function countDeadLetters(model: Pick<DeadLetterModelLike, "countDocuments">, guildId: string): Promise<number> {
  return model.countDocuments({ guildId });
}

export async function clearDeadLetters(
  model: Pick<DeadLetterModelLike, "deleteMany">,
  guildId: string,
  options?: Record<string, unknown>
): Promise<void> {
  await model.deleteMany({ guildId }, options);
}
