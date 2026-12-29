"use strict";

import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import type { SeenServices } from "../seen-items/seenRuntimeFactory.js";

import { isPermanentDiscordError, transientErrorMessage } from "../notification-delivery/outboundChannel.js";
import { createUpdateNotificationService, type UpdateNotificationServiceDeps } from "./updateNotificationService.js";
import { createReportRollbackFailure, type RollbackReportDeps } from "../dead-letters/rollbackDeadLetters.js";

type GeneratedDeps =
  | "persistFetchSnapshot"
  | "reportRollbackFailure"
  | "resolveOutboundChannel"
  | "claimSeenUpdate"
  | "rollbackSeenUpdate"
  | "seedSeenUpdates"
  | "loadSeenUpdates"
  | "setSeenHashVersion"
  | "disableUpdatesForChannelError"
  | "isPermanentDiscordError"
  | "transientErrorMessage";

export type UpdateNotificationRuntimeDeps = Omit<UpdateNotificationServiceDeps, GeneratedDeps>
  & RollbackReportDeps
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
    normalizePendingUpdateArray, toEntries, rotateAfter, mapToObject, sleepIfPositive,
    PENDING_UPDATE_MAX_AGE_MS, PENDING_UPDATE_MAX_ATTEMPTS, PENDING_UPDATES_PER_GAME_LIMIT,
    MAX_UPDATES_PER_CYCLE, DISCORD_SEND_DELAY_MS, GUILD_PROCESS_CONCURRENCY
  } = deps;
  const { claimSeenUpdate, rollbackSeenUpdate, seedSeenUpdates, loadSeenUpdates, disableUpdatesForChannelError, setSeenHashVersion } = seenRepository;
  const reportRollbackFailure = createReportRollbackFailure(deps);

  return createUpdateNotificationService({
    GuildModel, GuildDeadLetterModel, logger, runConcurrent, resolveOutboundChannel,
    claimSeenUpdate, rollbackSeenUpdate, seedSeenUpdates, loadSeenUpdates, setSeenHashVersion, disableUpdatesForChannelError, reportRollbackFailure,
    isPermanentDiscordError, transientErrorMessage,
    normalizePendingUpdateArray, toEntries, rotateAfter, mapToObject,
    getLatestForAllGames, decodeUpdateFetchSnapshot, setUpdatesCache, persistFetchSnapshot: saveFetchSnapshot, loadFetchSnapshot, buildUpdateEmbed, sleepIfPositive,
    PENDING_UPDATE_MAX_AGE_MS, PENDING_UPDATE_MAX_ATTEMPTS,
    PENDING_UPDATES_PER_GAME_LIMIT, MAX_UPDATES_PER_CYCLE,
    DISCORD_SEND_DELAY_MS, GUILD_PROCESS_CONCURRENCY
  });
}
