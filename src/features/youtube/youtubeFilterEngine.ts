"use strict";

import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { YouTubeChannelSubscription, YouTubeFilters } from "../guild-config/youtubeSettingsTypes.js";
import type { YouTubeVideo, YouTubeVideoMetadata } from "./youtubeTypes.js";
import type { PreparedVideo } from "./youtubeDeliveryPlanner.js";
import type { MetadataResolver } from "./youtubeMetadataResolver.js";
import { videoPassesYouTubeTitleFilter } from "./youtubeDeliveryPolicy.js";

interface YouTubeFilterEngineDeps {
  fetchYouTubeVideoMetadata: MetadataResolver;
  videoPassesYouTubeFilters(metadata: YouTubeVideoMetadata, filters?: YouTubeFilters | null): boolean;
}

export type VideoPreparation =
  | { kind: "ready"; item: PreparedVideo }
  | { kind: "filtered" }
  | { kind: "awaiting-premiere" };

export function createYouTubeFilterEngine(deps: YouTubeFilterEngineDeps) {
  async function prepareVideo(
    guild: GuildSettings,
    channel: YouTubeChannelSubscription,
    video: YouTubeVideo,
    resolveMetadata: MetadataResolver = deps.fetchYouTubeVideoMetadata
  ): Promise<VideoPreparation> {
    if (!videoPassesYouTubeTitleFilter(video, guild.youtubeTitleIncludeWords)) return { kind: "filtered" };
    const metadata = await resolveMetadata(video);
    if (deps.videoPassesYouTubeFilters(metadata, guild.youtubeFilters)) return { kind: "ready", item: { channel, video, metadata } };
    if (metadata.isPremiere) return { kind: "awaiting-premiere" };
    const onlyDurationMissing = metadata.durationSeconds === null
      && deps.videoPassesYouTubeFilters({ ...metadata, durationSeconds: Number.MAX_SAFE_INTEGER }, guild.youtubeFilters);
    if (onlyDurationMissing) throw new Error(`YouTube nu a returnat durata pentru ${video.videoId}; durata minima nu poate fi verificata`);
    return { kind: "filtered" };
  }

  return { prepareVideo };
}
