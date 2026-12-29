"use strict";

import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import { createReportRollbackFailure, type RollbackReportDeps } from "../dead-letters/rollbackDeadLetters.js";

import { transientErrorMessage } from "../notification-delivery/outboundChannel.js";
import { createYouTubeSource, type YouTubeSourceDeps } from "./youtubeSource.js";
import { createYouTubeRepository, type YouTubeRepositoryDeps } from "./youtubeRepository.js";
import { createYouTubeNotificationService, type YouTubeNotificationServiceDeps } from "./youtubeNotificationService.js";
import { createYouTubePendingDeliveries, type PendingDeliveryModelLike } from "./youtubePendingDeliveries.js";
import { createYoutubeStateReader, type YoutubeSliceReaderModel, type YoutubeStateReaderDeps } from "./youtubeStateReader.js";

export type YouTubeNotificationRuntimeDeps = Pick<YouTubeSourceDeps, "httpReq" | "safeCheerioLoad">
  & Pick<YouTubeRepositoryDeps, "GuildYoutubeErrorModel" | "withMongoRetry">
  & Pick<YouTubeNotificationServiceDeps, "runConcurrent" | "sleepIfPositive" | "GUILD_PROCESS_CONCURRENCY" | "FETCH_CONCURRENCY">
  & RollbackReportDeps
  & {
    GuildModel: YouTubeRepositoryDeps["GuildModel"] & YoutubeStateReaderDeps["guildModel"];
    GuildSeenYoutubeModel: YouTubeRepositoryDeps["GuildSeenYoutubeModel"] & PendingDeliveryModelLike;
    GuildYoutubeStateModel: YoutubeSliceReaderModel;
  };

export function createYouTubeNotificationRuntime(
  deps: YouTubeNotificationRuntimeDeps,
  resolveOutboundChannel: OutboundChannelResolver
) {
  const { logger, runConcurrent, sleepIfPositive, GUILD_PROCESS_CONCURRENCY } = deps;
  const reportRollbackFailure = createReportRollbackFailure(deps);

  const youtubeSource = createYouTubeSource({
    httpReq: deps.httpReq,
    safeCheerioLoad: deps.safeCheerioLoad
  });
  const youtubeRepository = createYouTubeRepository({
    GuildModel: deps.GuildModel,
    GuildSeenYoutubeModel: deps.GuildSeenYoutubeModel,
    GuildYoutubeErrorModel: deps.GuildYoutubeErrorModel,
    withMongoRetry: deps.withMongoRetry,
    adminAlert: async (kind, title, body, guildId, subject) => {
      await deps.adminAlert?.(kind, title, body, guildId, subject);
    },
    logger
  });
  const youtubeStateReader = createYoutubeStateReader({
    guildModel: deps.GuildModel,
    stateModel: deps.GuildYoutubeStateModel
  });
  const youtubeService = createYouTubeNotificationService({
    listActiveGuilds: youtubeStateReader.listActiveGuilds,
    logger,
    runConcurrent,
    sleepIfPositive,
    fetchYouTubeFeed: youtubeSource.fetchYouTubeFeed,
    fetchYouTubeVideoMetadata: youtubeSource.fetchYouTubeVideoMetadata,
    videoPassesYouTubeFilters: youtubeSource.videoPassesYouTubeFilters,
    claimVideo: youtubeRepository.claimVideo,
    rollbackVideo: youtubeRepository.rollbackVideo,
    pendingDeliveries: createYouTubePendingDeliveries(deps.GuildSeenYoutubeModel, deps.withMongoRetry),
    recordChannelSuccess: youtubeRepository.recordChannelSuccess,
    recordChannelError: youtubeRepository.recordChannelError,
    disableNotificationsForChannelError: youtubeRepository.disableNotificationsForChannelError,
    removeRouteForChannelError: youtubeRepository.removeRouteForChannelError,
    resolveOutboundChannel,
    transientErrorMessage,
    GUILD_PROCESS_CONCURRENCY,
    FETCH_CONCURRENCY: deps.FETCH_CONCURRENCY,
    reportRollbackFailure
  });

  return { youtubeSource, youtubeRepository, youtubeService, youtubeStateReader };
}
