"use strict";

import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import type { SeenServices } from "../seen-items/seenRuntimeFactory.js";
import { createReportRollbackFailure, type RollbackReportDeps } from "../dead-letters/rollbackDeadLetters.js";

import { isPermanentDiscordError, transientErrorMessage } from "../notification-delivery/outboundChannel.js";
import { createDlcNotificationService, type DlcNotificationServiceDeps } from "./dlcNotificationService.js";
import { fetchGameDlcs, type DlcSourceDeps } from "./dlcSourceService.js";

const MAX_DLCS_PER_CYCLE = 10;
const DLC_FETCH_CONCURRENCY = 3;

type ExternalDeps =
  | "GuildModel"
  | "runConcurrent"
  | "fetchSteamPriceDetails"
  | "sleepIfPositive"
  | "DEFAULT_CURRENCY"
  | "DISCORD_SEND_DELAY_MS"
  | "GUILD_PROCESS_CONCURRENCY";

export type DlcNotificationRuntimeDeps = Pick<DlcNotificationServiceDeps, ExternalDeps>
  & Pick<DlcSourceDeps, "httpReq" | "safeCheerioLoad">
  & RollbackReportDeps;

export function createDlcNotificationRuntime(
  deps: DlcNotificationRuntimeDeps,
  resolveOutboundChannel: OutboundChannelResolver,
  seenRepository: SeenServices
) {
  const {
    GuildModel, logger, runConcurrent, DEFAULT_CURRENCY, sleepIfPositive,
    DISCORD_SEND_DELAY_MS, GUILD_PROCESS_CONCURRENCY, httpReq, safeCheerioLoad
  } = deps;
  const { claimSeenDlc, rollbackSeenDlc, loadSeenDlcs, seedSeenDlcs, disableDlcForChannelError } = seenRepository;
  const reportRollbackFailure = createReportRollbackFailure(deps);

  return createDlcNotificationService({
    GuildModel,
    logger,
    runConcurrent,
    resolveOutboundChannel,
    claimSeenDlc,
    rollbackSeenDlc,
    loadSeenDlcs,
    seedSeenDlcs,
    disableDlcForChannelError,
    reportRollbackFailure,
    isPermanentDiscordError,
    transientErrorMessage,
    fetchGameDlcs,
    fetchSteamPriceDetails: deps.fetchSteamPriceDetails,
    dlcSource: { httpReq, safeCheerioLoad, logger },
    sleepIfPositive,
    DEFAULT_CURRENCY,
    MAX_DLCS_PER_CYCLE,
    DLC_FETCH_CONCURRENCY,
    DISCORD_SEND_DELAY_MS,
    GUILD_PROCESS_CONCURRENCY
  });
}
