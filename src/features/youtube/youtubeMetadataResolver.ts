"use strict";

import type { YouTubeVideo, YouTubeVideoMetadata } from "../../sources/youtube/youtubeTypes.js";

export type MetadataResolver = (video: YouTubeVideo) => Promise<YouTubeVideoMetadata>;

interface YouTubeMetadataResolverDeps {
  fetchYouTubeVideoMetadata: MetadataResolver;
}

export function createYouTubeMetadataResolver(deps: YouTubeMetadataResolverDeps) {
  function createMetadataCache(): MetadataResolver {
    const cache = new Map<string, Promise<YouTubeVideoMetadata>>();
    return (video: YouTubeVideo) => {
      const cached = cache.get(video.videoId);
      if (cached) return cached;
      const pending = deps.fetchYouTubeVideoMetadata(video);
      cache.set(video.videoId, pending);
      void pending.catch(() => {
        if (cache.get(video.videoId) === pending) cache.delete(video.videoId);
      });
      return pending;
    };
  }

  return { createMetadataCache };
}
