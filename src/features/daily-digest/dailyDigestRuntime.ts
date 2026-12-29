import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import type { SeenServices } from "../seen-items/seenRuntimeFactory.js";
import { createReportRollbackFailure, type RollbackReportDeps } from "../dead-letters/rollbackDeadLetters.js";
import { isPermanentDiscordError, transientErrorMessage } from "../notification-delivery/outboundChannel.js";
import { stopModuleAfterChannelLoss } from "../notification-delivery/channelLoss.js";
import { DAILY_DIGEST_CHANNEL_LOSS } from "./dailyDigestChannelLoss.js";
import { createDailyDigestService, type DailyDigestServiceDeps } from "./dailyDigestService.js";

type GeneratedDeps =
  | "resolveOutboundChannel"
  | "claimSeenUpdate"
  | "rollbackSeenUpdate"
  | "claimSeenDiscount"
  | "rollbackSeenDiscount"
  | "disableDigestForChannelError"
  | "reportRollbackFailure"
  | "isPermanentDiscordError"
  | "transientErrorMessage"
  | "now";

export type DailyDigestRuntimeDeps = Omit<DailyDigestServiceDeps, GeneratedDeps>
  & RollbackReportDeps
  & { OP_UPDATE_OPTS: Record<string, unknown> };

export function createDailyDigestRuntime(deps: DailyDigestRuntimeDeps, resolveOutboundChannel: OutboundChannelResolver, seen: SeenServices) {
  return createDailyDigestService({
    GuildModel: deps.GuildModel,
    logger: deps.logger,
    runConcurrent: deps.runConcurrent,
    resolveOutboundChannel,
    claimSeenUpdate: seen.claimSeenUpdate,
    rollbackSeenUpdate: seen.rollbackSeenUpdate,
    claimSeenDiscount: seen.claimSeenDiscount,
    rollbackSeenDiscount: seen.rollbackSeenDiscount,
    disableDigestForChannelError: (guildId, channelId, message) => stopModuleAfterChannelLoss(
      { GuildModel: deps.GuildModel, adminAlert: deps.adminAlert, updateOptions: deps.OP_UPDATE_OPTS },
      DAILY_DIGEST_CHANNEL_LOSS, guildId, channelId, message
    ),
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
