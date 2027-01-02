"use strict";

import type { CollectionFilter, CollectionSort } from "../../shared/collectionQueries.js";
import { dateNow } from "../../shared/clock.js";

interface YouTubeErrorEntry {
  channelId: string;
  channelName: string;
  message: string;
  at: Date | string;
}

export interface GuildYoutubeErrorRecord {
  _id?: unknown;
  guildId: string;
  channelId?: string;
  channelName?: string;
  message?: string;
  at?: Date | string;
}

interface YoutubeErrorQueryLike {
  sort: (spec: CollectionSort<"guildYoutubeErrors">) => YoutubeErrorQueryLike;
  skip: (count: number) => YoutubeErrorQueryLike;
  limit: (count: number) => YoutubeErrorQueryLike;
  lean: () => Promise<GuildYoutubeErrorRecord[]>;
}

export interface YoutubeErrorModelLike {
  create: (doc: GuildYoutubeErrorRecord) => Promise<unknown>;
  deleteMany: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildYoutubeErrors", Filter>, options?: Record<string, unknown>) => Promise<{ deletedCount?: number }>;
  countDocuments: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildYoutubeErrors", Filter>) => Promise<number>;
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildYoutubeErrors", Filter>) => YoutubeErrorQueryLike;
}

export const YOUTUBE_ERROR_LIMIT = 20;
export async function recordYoutubeError(
  model: Pick<YoutubeErrorModelLike, "create" | "find" | "deleteMany">,
  guildId: string,
  entry: Omit<YouTubeErrorEntry, "at">
): Promise<void> {
  await model.create({
    guildId,
    channelId: entry.channelId || "",
    channelName: entry.channelName || "",
    message: entry.message || "",
    at: dateNow()
  });
  const overflow = await model.find({ guildId }).sort({ at: -1 }).skip(YOUTUBE_ERROR_LIMIT).limit(YOUTUBE_ERROR_LIMIT).lean();
  if (overflow.length > 0) {
    await model.deleteMany({ _id: { $in: overflow.map(doc => doc._id) } });
  }
}

export async function listYoutubeErrors(model: Pick<YoutubeErrorModelLike, "find">, guildId: string): Promise<GuildYoutubeErrorRecord[]> {
  return model.find({ guildId }).sort({ at: -1 }).limit(YOUTUBE_ERROR_LIMIT).lean();
}

export async function countYoutubeErrors(model: Pick<YoutubeErrorModelLike, "countDocuments">, guildId: string): Promise<number> {
  return model.countDocuments({ guildId });
}

export async function clearYoutubeErrors(
  model: Pick<YoutubeErrorModelLike, "deleteMany">,
  guildId: string,
  options?: Record<string, unknown>
): Promise<void> {
  await model.deleteMany({ guildId }, options);
}
