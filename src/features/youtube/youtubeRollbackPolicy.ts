"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import type { PreparedVideo } from "./youtubeDeliveryPlanner.js";
import type { DeliveryState } from "./youtubeDeliveryExecutor.js";
import type { VideoKey, YouTubePendingDeliveries } from "./youtubePendingDeliveries.js";
import { rollbackOrReport, type ReportRollbackFailure } from "../notification-delivery/rollbackReporter.js";

interface YouTubeRollbackPolicyDeps {
  rollbackVideo(guildId: string, channelId: string, videoId: string): Promise<void>;
  savePendingDestinations: YouTubePendingDeliveries["save"];
  logger: LoggerFunction;
  reportRollbackFailure?: ReportRollbackFailure;
}

export function createYouTubeRollbackPolicy(deps: YouTubeRollbackPolicyDeps) {
  const { rollbackVideo, savePendingDestinations, logger, reportRollbackFailure } = deps;

  async function rollbackClaimedVideo(guildId: string, channelId: string, videoId: string): Promise<void> {
    await rollbackOrReport(() => rollbackVideo(guildId, channelId, videoId), logger, { guildId, kind: "youtube", itemId: videoId }, reportRollbackFailure);
  }

  async function keepForRetry(guildId: string, video: VideoKey, destinationIds: readonly string[]): Promise<void> {
    await rollbackOrReport(() => savePendingDestinations(guildId, video, destinationIds), logger, { guildId, kind: "youtube", itemId: video.videoId }, reportRollbackFailure);
  }

  async function releaseVideo(guildId: string, video: VideoKey, retryDestinationIds: readonly string[] | undefined): Promise<void> {
    if (retryDestinationIds) await keepForRetry(guildId, video, retryDestinationIds);
    else await rollbackClaimedVideo(guildId, video.channelId, video.videoId);
  }

  async function releaseItems(guildId: string, items: PreparedVideo[]): Promise<void> {
    for (const item of items) {
      await releaseVideo(guildId, { channelId: item.channel.channelId, videoId: item.video.videoId }, item.retryDestinationIds);
    }
  }

  async function releaseUndelivered(guildId: string, states: readonly DeliveryState[]): Promise<void> {
    for (const { item, succeededDestinations, undeliveredDestinationIds } of states) {
      const video = { channelId: item.channel.channelId, videoId: item.video.videoId };
      if (succeededDestinations === 0 && !item.retryDestinationIds) await rollbackClaimedVideo(guildId, video.channelId, video.videoId);
      else if (undeliveredDestinationIds.length > 0) await keepForRetry(guildId, video, undeliveredDestinationIds);
    }
  }

  return { releaseVideo, releaseItems, releaseUndelivered };
}
