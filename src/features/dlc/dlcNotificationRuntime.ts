"use strict";

import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import type { SeenServices } from "../seen-items/seenRuntimeFactory.js";

import { transientErrorMessage } from "../notification-delivery/outboundChannel.js";
import { createDlcNotificationService, type DlcNotificationServiceDeps } from "./dlcNotificationService.js";
import { fetchGameDlcs, type DlcSourceDeps } from "./dlcSourceService.js";

const MAX_DLCS_PER_CYCLE = 10;
const DLC_FETCH_CONCURRENCY = 3;

type ExternalDeps =
  | "GuildModel"
  | "logger"
  | "runConcurrent"
  | "fetchSteamPriceDetails"
  | "DEFAULT_CURRENCY"
  | "GUILD_PROCESS_CONCURRENCY";

export type DlcNotificationRuntimeDeps = Pick<DlcNotificationServiceDeps, ExternalDeps>
  & Pick<DlcSourceDeps, "httpReq" | "safeCheerioLoad">;

export function createDlcNotificationRuntime(
  deps: DlcNotificationRuntimeDeps,
  resolveOutboundChannel: OutboundChannelResolver,
  seenRepository: SeenServices
) {
  const {
    GuildModel, logger, runConcurrent, DEFAULT_CURRENCY,
    GUILD_PROCESS_CONCURRENCY, httpReq, safeCheerioLoad
  } = deps;
  const { canAnnounceDlc, loadSeenDlcs, seedSeenDlcs, disableDlcForChannelError } = seenRepository;

  return createDlcNotificationService({
    GuildModel,
    logger,
    runConcurrent,
    resolveOutboundChannel,
    canAnnounceDlc,
    loadSeenDlcs,
    seedSeenDlcs,
    disableDlcForChannelError,
    transientErrorMessage,
    fetchGameDlcs,
    fetchSteamPriceDetails: deps.fetchSteamPriceDetails,
    dlcSource: { httpReq, safeCheerioLoad, logger },
    DEFAULT_CURRENCY,
    MAX_DLCS_PER_CYCLE,
    DLC_FETCH_CONCURRENCY,
    GUILD_PROCESS_CONCURRENCY
  });
}
