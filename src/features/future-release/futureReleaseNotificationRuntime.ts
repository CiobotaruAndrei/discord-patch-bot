"use strict";

import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import { createFutureReleaseStateReader, type FutureReleaseStateModel } from "./futureReleaseStateReader.js";
import { createFutureReleaseNotificationService, type FutureReleaseNotificationServiceDeps } from "./futureReleaseNotificationService.js";

export type FutureReleaseNotificationRuntimeDeps = Omit<FutureReleaseNotificationServiceDeps, "GuildModel" | "listSubscribedGuilds" | "resolveOutboundChannel" | "now"> & {
  GuildModel: FutureReleaseNotificationServiceDeps["GuildModel"] & Parameters<typeof createFutureReleaseStateReader>[1];
  GuildFutureReleaseModel: FutureReleaseStateModel;
};

export function createFutureReleaseNotificationRuntime(
  deps: FutureReleaseNotificationRuntimeDeps,
  resolveOutboundChannel: OutboundChannelResolver
) {
  return createFutureReleaseNotificationService({
    GuildModel: deps.GuildModel,
    listSubscribedGuilds: createFutureReleaseStateReader(deps.GuildFutureReleaseModel, deps.GuildModel).listSubscribedGuilds,
    logger: deps.logger,
    resolveOutboundChannel,
    searchSteamGameByName: deps.searchSteamGameByName,
    chooseBestSteamMatch: deps.chooseBestSteamMatch,
    fetchSteamPriceDetails: deps.fetchSteamPriceDetails,
    DEFAULT_CURRENCY: deps.DEFAULT_CURRENCY,
    withMongoRetry: deps.withMongoRetry,
    adminAlert: deps.adminAlert
  });
}
