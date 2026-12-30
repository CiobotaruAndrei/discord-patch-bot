import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import type { SeenRepositoryDeps } from "../seen-items/seenRepository.js";
import type { SeenServices } from "../seen-items/seenRuntimeFactory.js";
import { transientErrorMessage } from "../notification-delivery/outboundChannel.js";
import { stopModuleAfterChannelLoss } from "../notification-delivery/channelLoss.js";
import { DAILY_DIGEST_CHANNEL_LOSS } from "./dailyDigestChannelLoss.js";
import { createDailyDigestService, type DailyDigestServiceDeps } from "./dailyDigestService.js";

type GeneratedDeps =
  | "resolveOutboundChannel"
  | "canAnnounceUpdate"
  | "seedSeenUpdates"
  | "canAnnounceDiscount"
  | "seedSeenDiscounts"
  | "disableDigestForChannelError"
  | "transientErrorMessage"
  | "now";

export type DailyDigestRuntimeDeps = Omit<DailyDigestServiceDeps, GeneratedDeps>
  & Pick<SeenRepositoryDeps, "adminAlert" | "OP_UPDATE_OPTS">;

export function createDailyDigestRuntime(deps: DailyDigestRuntimeDeps, resolveOutboundChannel: OutboundChannelResolver, seen: SeenServices) {
  return createDailyDigestService({
    GuildModel: deps.GuildModel,
    logger: deps.logger,
    runConcurrent: deps.runConcurrent,
    resolveOutboundChannel,
    canAnnounceUpdate: seen.canAnnounceUpdate,
    seedSeenUpdates: seen.seedSeenUpdates,
    canAnnounceDiscount: seen.canAnnounceDiscount,
    seedSeenDiscounts: seen.seedSeenDiscounts,
    disableDigestForChannelError: (guildId, channelId, message) => stopModuleAfterChannelLoss(
      { GuildModel: deps.GuildModel, adminAlert: deps.adminAlert, updateOptions: deps.OP_UPDATE_OPTS },
      DAILY_DIGEST_CHANNEL_LOSS, guildId, channelId, message
    ),
    transientErrorMessage,
    normalizePendingUpdateArray: deps.normalizePendingUpdateArray,
    normalizePendingDiscountArray: deps.normalizePendingDiscountArray,
    toEntries: deps.toEntries,
    formatPrice: deps.formatPrice,
    DEFAULT_CURRENCY: deps.DEFAULT_CURRENCY,
    GUILD_PROCESS_CONCURRENCY: deps.GUILD_PROCESS_CONCURRENCY
  });
}
