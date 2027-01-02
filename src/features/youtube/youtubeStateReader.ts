"use strict";

import type { CollectionFilter } from "../../shared/collectionQueries.js";
import type { GuildFindModel } from "../guild-config/guildDocumentWrites.js";
import { YOUTUBE_FIELDS } from "../../shared/guildYoutubeFields.js";

import type { YoutubeField } from "../../shared/guildYoutubeFields.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";

type YoutubeSlice = Pick<GuildSettings, YoutubeField>;

export interface YoutubeSliceDocument extends YoutubeSlice {
  _id?: unknown;
}

interface GuildLeanQuery<T> {
  lean: () => Promise<T[]>;
}

export type YoutubeGuildReaderModel = GuildFindModel<GuildSettings>;

export interface YoutubeSliceReaderModel {
  find: <Filter extends Record<string, unknown>>(filter: CollectionFilter<"guildYoutubeState", Filter>) => GuildLeanQuery<YoutubeSliceDocument>;
}

export interface YoutubeStateReaderDeps {
  guildModel: YoutubeGuildReaderModel;
  stateModel: YoutubeSliceReaderModel;
}

export interface YoutubeStateReader {
  listActiveGuilds: () => Promise<GuildSettings[]>;
}

const ACTIVE_FILTER = { "youtubeChannels.0": { $exists: true } };

function copyField<K extends YoutubeField>(target: YoutubeSlice, source: YoutubeSlice, field: K): void {
  const value = source[field];
  if (value !== undefined) target[field] = value;
}

function youtubeSliceOf(document: YoutubeSlice): YoutubeSlice {
  const slice: YoutubeSlice = {};
  for (const field of YOUTUBE_FIELDS) copyField(slice, document, field);
  return slice;
}

function idOf(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function createYoutubeStateReader(deps: YoutubeStateReaderDeps): YoutubeStateReader {
  const { guildModel, stateModel } = deps;

  async function guildsById(ids: readonly string[]): Promise<Map<string, GuildSettings>> {
    const found = new Map<string, GuildSettings>();
    if (ids.length === 0) return found;
    for (const guild of await guildModel.find({ _id: { $in: [...ids] } }).lean()) {
      found.set(guild._id, guild);
    }
    return found;
  }

  async function listActiveGuilds(): Promise<GuildSettings[]> {
    const slices = new Map<string, YoutubeSlice>();
    for (const document of await stateModel.find(ACTIVE_FILTER).lean()) {
      const guildId = idOf(document._id);
      if (guildId) slices.set(guildId, youtubeSliceOf(document));
    }

    const guilds = await guildsById([...slices.keys()]);
    return [...slices].map(([guildId, slice]) => ({ ...(guilds.get(guildId) ?? { _id: guildId }), ...slice }));
  }

  return { listActiveGuilds };
}
