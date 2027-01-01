import type { YouTubeVideoMetadata } from "../../sources/youtube/youtubeTypes.js";
import type { YouTubeFilters } from "../guild-config/youtubeSettingsTypes.js";
import { numberFrom } from "../../shared/plainValues.js";

export function videoPassesYouTubeFilters(metadata: YouTubeVideoMetadata, filters: YouTubeFilters | null | undefined): boolean {
  if ((filters?.excludeShorts ?? true) && metadata.isShort) return false;
  if ((filters?.excludeLives ?? true) && metadata.isLive) return false;
  if ((filters?.excludePremieres ?? true) && metadata.isPremiere) return false;
  if (metadata.isLive && metadata.durationSeconds === 0) return true;
  const minimum = Number.isFinite(filters?.minDurationSeconds)
    ? Math.max(0, numberFrom(filters?.minDurationSeconds))
    : 0;
  if (minimum > 0 && (metadata.durationSeconds === null || metadata.durationSeconds < minimum)) return false;
  return true;
}
