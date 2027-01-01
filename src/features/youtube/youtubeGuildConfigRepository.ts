"use strict";

import { REPEATABLE_WRITE } from "../../shared/repeatableWrite.js";
import { isRecord } from "../../shared/unknownValues.js";
import { guildPath, type GuildReadWriteModel, type GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import { dateNow } from "../../shared/clock.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { YouTubeChannelSubscription } from "../guild-config/youtubeSettingsTypes.js";
import { MAX_YOUTUBE_ROUTE_DESTINATIONS, YOUTUBE_TITLE_WORD_LIMIT } from "./youtubeDeliveryPolicy.js";
import { matchedDocument, updatedDocument } from "../../shared/persistenceOutcome.js";


export type YouTubeConfigGuildModel = GuildReadWriteModel<Promise<{
  youtubeChannels?: Array<{ channelId: string }>;
  youtubeChannelRoutes?: Array<{ channelId: string; discordChannelIds: string[] }>;
  youtubeTitleIncludeWords?: string[];
} | null>>;

export const MAX_YOUTUBE_CHANNELS = 25;

export function buildYouTubeChannelUpsertPipeline(subscription: YouTubeChannelSubscription, maxChannels: number) {
  return [{
    $set: {
      youtubeChannels: {
        $let: {
          vars: { existing: { $ifNull: ["$youtubeChannels", []] } },
          in: {
            $cond: [
              { $or: [
                { $in: [subscription.channelId, { $map: { input: "$$existing", as: "channel", in: "$$channel.channelId" } }] },
                { $gte: [{ $size: "$$existing" }, maxChannels] }
              ] },
              "$$existing",
              { $concatArrays: ["$$existing", [{ $literal: subscription }]] }
            ]
          }
        }
      }
    }
  }];
}

export function buildYouTubeTitleWordAddPipeline(word: string, maxWords: number) {
  return [{
    $set: {
      youtubeTitleIncludeWords: {
        $let: {
          vars: { existing: { $ifNull: ["$youtubeTitleIncludeWords", []] } },
          in: {
            $cond: [
              { $or: [
                { $in: [{ $literal: word }, "$$existing"] },
                { $gte: [{ $size: "$$existing" }, maxWords] }
              ] },
              "$$existing",
              { $concatArrays: ["$$existing", [{ $literal: word }]] }
            ]
          }
        }
      }
    }
  }];
}

export function buildYouTubeRouteAddPipeline(youtubeChannelId: string, discordChannelId: string, maxDestinations: number) {
  return [{
    $set: {
      youtubeChannelRoutes: {
        $let: {
          vars: { routes: { $ifNull: ["$youtubeChannelRoutes", []] } },
          in: {
            $cond: [
              { $in: [youtubeChannelId, { $map: { input: "$$routes", as: "route", in: "$$route.channelId" } }] },
              { $map: { input: "$$routes", as: "route", in: {
                $cond: [
                  { $eq: ["$$route.channelId", youtubeChannelId] },
                  { $mergeObjects: ["$$route", { discordChannelIds: {
                    $let: {
                      vars: { ids: { $ifNull: ["$$route.discordChannelIds", []] } },
                      in: {
                        $cond: [
                          { $or: [
                            { $in: [discordChannelId, "$$ids"] },
                            { $gte: [{ $size: "$$ids" }, maxDestinations] }
                          ] },
                          "$$ids",
                          { $concatArrays: ["$$ids", [discordChannelId]] }
                        ]
                      }
                    }
                  } }] },
                  "$$route"
                ]
              } } },
              { $concatArrays: ["$$routes", [{ channelId: youtubeChannelId, discordChannelIds: [discordChannelId] }]] }
            ]
          }
        }
      }
    }
  }];
}

export async function addYouTubeChannelSubscription(
  GuildModel: YouTubeConfigGuildModel,
  guildId: string,
  subscription: YouTubeChannelSubscription
): Promise<{ alreadySubscribed: boolean; limitReached: boolean }> {
  const before = await GuildModel.findOneAndUpdate(
    { _id: guildId },
    buildYouTubeChannelUpsertPipeline(subscription, MAX_YOUTUBE_CHANNELS),
    { upsert: true }
  );
  const existing = before?.youtubeChannels || [];
  return {
    alreadySubscribed: existing.some(item => item.channelId === subscription.channelId),
    limitReached: existing.length >= MAX_YOUTUBE_CHANNELS
  };
}

export async function removeYouTubeChannelSubscription(
  GuildModel: YouTubeConfigGuildModel,
  guildId: string,
  channelId: string
): Promise<boolean> {
  const result = await GuildModel.updateOne(
    { _id: guildId, "youtubeChannels.channelId": channelId },
    { $pull: { youtubeChannels: { channelId }, youtubeChannelRoutes: { channelId } } }
  );
  return updatedDocument(result);
}

export function restoredYouTubeChannels(snapshot: Record<string, unknown>, restoredAt: Date): Record<string, unknown> | null {
  if (snapshot.youtubeHasActivated !== true || !Array.isArray(snapshot.youtubeChannels)) return null;
  return { youtubeChannels: snapshot.youtubeChannels.filter(isRecord).map(channel => ({ ...channel, announceAfter: restoredAt })) };
}

export async function setYouTubeNotificationChannel(GuildModel: YouTubeConfigGuildModel, guildId: string, channelId: string): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    { $set: { youtubeNotificationChannelId: channelId } },
    { upsert: true }
  );
}

export async function setYouTubeNotificationsEnabled(GuildModel: YouTubeConfigGuildModel, guildId: string, enabled: boolean): Promise<void> {
  const update = enabled
    ? { $set: { youtubeNotificationsEnabled: true, youtubeHasActivated: true } }
    : { $set: { youtubeNotificationsEnabled: false } };
  await GuildModel.updateOne({ _id: guildId }, update, { upsert: true });
}

export async function setYouTubeFilterFlag(GuildModel: YouTubeConfigGuildModel, guildId: string, field: string, enabled: boolean): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    { $set: guildPath("youtubeFilters", field, enabled) },
    { upsert: true }
  );
}

export async function setYouTubeMinDurationSeconds(GuildModel: YouTubeConfigGuildModel, guildId: string, seconds: number): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    { $set: { "youtubeFilters.minDurationSeconds": seconds } },
    { upsert: true }
  );
}

export async function addYouTubeRouteDestination(
  GuildModel: YouTubeConfigGuildModel,
  guildId: string,
  youtubeChannelId: string,
  discordChannelId: string
): Promise<{ saved: boolean }> {
  const updated = await GuildModel.findOneAndUpdate(
    { _id: guildId },
    buildYouTubeRouteAddPipeline(youtubeChannelId, discordChannelId, MAX_YOUTUBE_ROUTE_DESTINATIONS),
    { upsert: true, returnDocument: "after", ...REPEATABLE_WRITE }
  );
  const savedRoute = (updated?.youtubeChannelRoutes || []).find(route => route.channelId === youtubeChannelId);
  return { saved: (savedRoute?.discordChannelIds || []).includes(discordChannelId) };
}

export async function removeYouTubeChannelRoute(GuildModel: YouTubeConfigGuildModel, guildId: string, youtubeChannelId: string): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    { $pull: { youtubeChannelRoutes: { channelId: youtubeChannelId } } }
  );
}

export async function removeYouTubeRouteDestination(
  GuildModel: YouTubeConfigGuildModel,
  guildId: string,
  youtubeChannelId: string,
  discordChannelId: string
): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId, "youtubeChannelRoutes.channelId": youtubeChannelId },
    { $pull: { "youtubeChannelRoutes.$[route].discordChannelIds": discordChannelId } },
    { arrayFilters: [{ "route.channelId": youtubeChannelId }] }
  );
}

export async function addYouTubeTitleWord(GuildModel: YouTubeConfigGuildModel, guildId: string, word: string): Promise<{ saved: boolean }> {
  const updated = await GuildModel.findOneAndUpdate(
    { _id: guildId },
    buildYouTubeTitleWordAddPipeline(word, YOUTUBE_TITLE_WORD_LIMIT),
    { upsert: true, returnDocument: "after" }
  );
  return { saved: (updated?.youtubeTitleIncludeWords || []).includes(word) };
}

export async function removeYouTubeTitleWord(GuildModel: YouTubeConfigGuildModel, guildId: string, word: string): Promise<boolean> {
  return updatedDocument(await GuildModel.updateOne(
    { _id: guildId, youtubeTitleIncludeWords: word },
    { $pull: { youtubeTitleIncludeWords: word } }
  ));
}

export async function clearYouTubeTitleWords(GuildModel: YouTubeConfigGuildModel, guildId: string): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $set: { youtubeTitleIncludeWords: [] } }, { upsert: true });
}

const NO_CHANNEL_ERROR = { message: "", channelId: null, at: null };

function onlyChannel(channelId: string): { arrayFilters: object[] } {
  return { arrayFilters: [{ "channel.channelId": channelId }] };
}

export async function saveChannelSuccess(GuildModel: GuildWriteModel, guildId: string, channelId: string, newestVideoId: string): Promise<void> {
  await GuildModel.updateOne(
    { _id: guildId },
    {
      $set: {
        "youtubeChannels.$[channel].lastCheckedAt": dateNow(),
        "youtubeChannels.$[channel].lastVideoId": newestVideoId,
        "youtubeChannels.$[channel].lastError": NO_CHANNEL_ERROR
      }
    },
    onlyChannel(channelId)
  );
}

export async function saveChannelError(GuildModel: GuildWriteModel, guildId: string, channelId: string, message: string): Promise<void> {
  const at = dateNow();
  await GuildModel.updateOne(
    { _id: guildId },
    {
      $set: {
        "youtubeChannels.$[channel].lastCheckedAt": at,
        "youtubeChannels.$[channel].lastError": { message, channelId, at }
      }
    },
    onlyChannel(channelId)
  );
}

export async function clearChannelErrors(GuildModel: GuildWriteModel, guildId: string): Promise<void> {
  await GuildModel.updateOne({ _id: guildId, "youtubeChannels.0": { $exists: true } }, { $set: { "youtubeChannels.$[].lastError": NO_CHANNEL_ERROR } });
}

export async function dropLostNotificationChannel(
  GuildModel: GuildWriteModel,
  guildId: string,
  channelId: string
): Promise<{ result: WriteCounts; routesRemain: boolean }> {
  const onlyMainChannelLost = await GuildModel.updateOne(
    {
      _id: guildId,
      youtubeNotificationChannelId: channelId,
      youtubeChannelRoutes: { $elemMatch: { "discordChannelIds.0": { $exists: true } } }
    },
    { $set: { youtubeNotificationChannelId: null } }
  );
  if (matchedDocument(onlyMainChannelLost)) return { result: onlyMainChannelLost, routesRemain: true };
  const result = await GuildModel.updateOne(
    { _id: guildId, youtubeNotificationChannelId: channelId },
    { $set: { youtubeNotificationsEnabled: false, youtubeNotificationChannelId: null } }
  );
  return { result, routesRemain: false };
}

export function dropLostRouteDestination(GuildModel: GuildWriteModel, guildId: string, discordChannelId: string): Promise<WriteCounts> {
  return GuildModel.updateOne(
    { _id: guildId, "youtubeChannelRoutes.discordChannelIds": discordChannelId },
    { $pull: { "youtubeChannelRoutes.$[].discordChannelIds": discordChannelId } }
  );
}

export async function dropEmptyRoutes(GuildModel: GuildWriteModel, guildId: string): Promise<void> {
  await GuildModel.updateOne({ _id: guildId }, { $pull: { youtubeChannelRoutes: { discordChannelIds: { $size: 0 } } } });
}
