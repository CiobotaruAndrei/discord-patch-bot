"use strict";

import type { NotificationsRuntimeDeps } from "./notificationRuntimeContracts.js";
import type { OutboundChannelResolver } from "./outboxRuntimeFactory.js";
import type { SeenServices } from "./seenRuntimeFactory.js";
import { SUBSCRIPTION_ACTIVATIONS } from "./activationRecoverySpecs.js";
import type { SubscriptionKind } from "./subscriptionStateRepository.js";

import {
  DISCORD_PERMANENT_ERROR_CODES,
  isPermanentDiscordError,
  transientErrorMessage
} from "../notification-delivery/outboundChannel.js";
import { createOutboxServices, createIsStillSubscribed, outboxSubscriptionFilter } from "./outboxRuntimeFactory.js";
import { createSeenServices } from "./seenRuntimeFactory.js";
import { resumeInterruptedActivations } from "../notification-delivery/interruptedActivations.js";
import { createUpdateNotificationRuntime } from "./updateNotificationRuntime.js";
import { createDiscountNotificationRuntime } from "./discountNotificationRuntime.js";
import { createDlcNotificationRuntime } from "./dlcNotificationRuntime.js";
import { createDailyDigestRuntime } from "./dailyDigestRuntime.js";
import { createYouTubeNotificationRuntime } from "./youtubeNotificationRuntime.js";
import { createFutureReleaseNotificationRuntime } from "./futureReleaseNotificationRuntime.js";

function createNotificationDispatchServices(
  deps: NotificationsRuntimeDeps,
  resolveOutboundChannel: OutboundChannelResolver,
  seenRepository: SeenServices
) {
  const updateService = createUpdateNotificationRuntime(deps, resolveOutboundChannel, seenRepository);
  const { discountService, priceAlertService } = createDiscountNotificationRuntime(deps, resolveOutboundChannel, seenRepository);
  const { dlcService } = createDlcNotificationRuntime(deps, resolveOutboundChannel, seenRepository);
  const { youtubeSource, youtubeRepository, youtubeService } = createYouTubeNotificationRuntime(deps, resolveOutboundChannel);
  const futureReleaseService = createFutureReleaseNotificationRuntime(deps, resolveOutboundChannel);
  const digestService = createDailyDigestRuntime(deps, resolveOutboundChannel, seenRepository);

  return {
    digestService,
    updateService,
    discountService,
    priceAlertService,
    dlcService,
    youtubeSource,
    youtubeRepository,
    youtubeService,
    futureReleaseService
  };
}

function createNotificationRuntime(deps: NotificationsRuntimeDeps) {
  const { enqueueOutbox, resolveOutboundChannel, drainOutbox } = createOutboxServices(deps);
  const seenRepository = createSeenServices(deps);
  const {
    digestService,
    updateService,
    discountService,
    priceAlertService,
    dlcService,
    youtubeSource,
    youtubeRepository,
    youtubeService,
    futureReleaseService
  } = createNotificationDispatchServices(deps, resolveOutboundChannel, seenRepository);
  const {
    claimSeenUpdate, rollbackSeenUpdate, seedSeenUpdates, disableUpdatesForChannelError,
    claimSeenDiscount, rollbackSeenDiscount, seedSeenDiscounts, disableDiscountsForChannelError,
    claimSeenDlc, rollbackSeenDlc, seedSeenDlcs, loadSeenDlcs, disableDlcForChannelError
  } = seenRepository;

  function afterRecovering<Args extends unknown[]>(kind: SubscriptionKind, check: (...args: Args) => Promise<void>) {
    return async (...args: Args): Promise<void> => {
      await resumeInterruptedActivations(deps, SUBSCRIPTION_ACTIVATIONS[kind]);
      return check(...args);
    };
  }

  return {
    DISCORD_PERMANENT_ERROR_CODES,
    isPermanentDiscordError,
    transientErrorMessage,
    resolveOutboundChannel,
    claimSeenUpdate,
    rollbackSeenUpdate,
    seedSeenUpdates,
    disableUpdatesForChannelError,
    processGuildUpdates: updateService.processGuildUpdates,
    buildOptimizedGameList: updateService.buildOptimizedGameList,
    checkForUpdates: afterRecovering("updates", updateService.checkForUpdates),
    claimSeenDiscount,
    rollbackSeenDiscount,
    seedSeenDiscounts,
    disableDiscountsForChannelError,
    processGuildDiscounts: discountService.processGuildDiscounts,
    processGuildPriceAlerts: priceAlertService.processGuildPriceAlerts,
    checkForDiscounts: afterRecovering("discounts", discountService.checkForDiscounts),
    claimSeenDlc,
    rollbackSeenDlc,
    seedSeenDlcs,
    loadSeenDlcs,
    disableDlcForChannelError,
    processGuildDlcs: dlcService.processGuildDlcs,
    checkForDlcs: afterRecovering("dlc", dlcService.checkForDlcs),
    seedBaselineDlc: dlcService.seedBaselineDlc,
    checkForFutureReleases: futureReleaseService.checkForFutureReleases,
    checkForDailyDigests: digestService.checkForDailyDigests,
    resolveYouTubeChannel: youtubeSource.resolveYouTubeChannel,
    fetchYouTubeFeed: youtubeSource.fetchYouTubeFeed,
    fetchYouTubeVideoMetadata: youtubeSource.fetchYouTubeVideoMetadata,
    videoPassesYouTubeFilters: youtubeSource.videoPassesYouTubeFilters,
    seedSeenVideos: youtubeRepository.seedSeenVideos,
    removeSeenChannel: youtubeRepository.removeSeenChannel,
    clearYouTubeErrors: youtubeRepository.clearErrors,
    checkForYouTube: youtubeService.checkForYouTube,
    drainOutbox,
    enqueueOutbox
  };
}

export type NotificationRuntime = ReturnType<typeof createNotificationRuntime>;

const notificationsModule = {
  createNotificationRuntime,
  createIsStillSubscribed,
  outboxSubscriptionFilter
};

export default notificationsModule;
