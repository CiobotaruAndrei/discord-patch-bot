import type { NotificationsRuntimeDeps } from "./notificationRuntimeContracts.js";
import type { OutboundChannelResolver } from "./outboxRuntimeFactory.js";
import type { SeenServices } from "./seenRuntimeFactory.js";
import { createReportRollbackFailure } from "./notificationRuntimeContracts.js";
import { isPermanentDiscordError, transientErrorMessage } from "../notification-delivery/outboundChannel.js";
import { createDailyDigestService } from "./dailyDigestService.js";

export function createDailyDigestRuntime(deps: NotificationsRuntimeDeps, resolveOutboundChannel: OutboundChannelResolver, seen: SeenServices) {
  return createDailyDigestService({
    GuildModel: deps.GuildModel,
    logger: deps.logger,
    runConcurrent: deps.runConcurrent,
    resolveOutboundChannel,
    claimSeenUpdate: seen.claimSeenUpdate,
    rollbackSeenUpdate: seen.rollbackSeenUpdate,
    claimSeenDiscount: seen.claimSeenDiscount,
    rollbackSeenDiscount: seen.rollbackSeenDiscount,
    disableDigestForChannelError: seen.disableDigestForChannelError,
    reportRollbackFailure: createReportRollbackFailure(deps),
    isPermanentDiscordError,
    transientErrorMessage,
    normalizePendingUpdateArray: deps.normalizePendingUpdateArray,
    normalizePendingDiscountArray: deps.normalizePendingDiscountArray,
    toEntries: deps.toEntries,
    formatPrice: deps.formatPrice,
    DEFAULT_CURRENCY: deps.DEFAULT_CURRENCY,
    GUILD_PROCESS_CONCURRENCY: deps.GUILD_PROCESS_CONCURRENCY
  });
}
