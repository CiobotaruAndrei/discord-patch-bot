"use strict";

import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import type { SeenServices } from "../seen-items/seenRuntimeFactory.js";

import { transientErrorMessage } from "../notification-delivery/outboundChannel.js";
import { createUpdateNotificationService, type UpdateNotificationServiceDeps } from "./updateNotificationService.js";

type GeneratedDeps =
  | "persistFetchSnapshot"
  | "resolveOutboundChannel"
  | "canAnnounceUpdate"
  | "seedSeenUpdates"
  | "loadSeenUpdates"
  | "setSeenHashVersion"
  | "disableUpdatesForChannelError"
  | "transientErrorMessage";

export type UpdateNotificationRuntimeDeps = Omit<UpdateNotificationServiceDeps, GeneratedDeps>
  & { saveFetchSnapshot?: UpdateNotificationServiceDeps["persistFetchSnapshot"] };

export function createUpdateNotificationRuntime(
  deps: UpdateNotificationRuntimeDeps,
  resolveOutboundChannel: OutboundChannelResolver,
  seenRepository: SeenServices
) {
  const {
    GuildModel, GuildDeadLetterModel, logger, runConcurrent,
    decodeUpdateFetchSnapshot, getLatestForAllGames, buildUpdateEmbed, setUpdatesCache,
    saveFetchSnapshot, loadFetchSnapshot,
    normalizePendingUpdateArray, toEntries, rotateAfter, mapToObject,
    PENDING_UPDATE_MAX_AGE_MS, PENDING_UPDATE_MAX_ATTEMPTS, PENDING_UPDATES_PER_GAME_LIMIT,
    MAX_UPDATES_PER_CYCLE, GUILD_PROCESS_CONCURRENCY
  } = deps;
  const { canAnnounceUpdate, seedSeenUpdates, loadSeenUpdates, disableUpdatesForChannelError, setSeenHashVersion } = seenRepository;

  return createUpdateNotificationService({
    GuildModel, GuildDeadLetterModel, logger, runConcurrent, resolveOutboundChannel,
    canAnnounceUpdate, seedSeenUpdates, loadSeenUpdates, setSeenHashVersion, disableUpdatesForChannelError,
    transientErrorMessage,
    normalizePendingUpdateArray, toEntries, rotateAfter, mapToObject,
    getLatestForAllGames, decodeUpdateFetchSnapshot, setUpdatesCache, persistFetchSnapshot: saveFetchSnapshot, loadFetchSnapshot, buildUpdateEmbed,
    PENDING_UPDATE_MAX_AGE_MS, PENDING_UPDATE_MAX_ATTEMPTS,
    PENDING_UPDATES_PER_GAME_LIMIT, MAX_UPDATES_PER_CYCLE,
    GUILD_PROCESS_CONCURRENCY
  });
}
