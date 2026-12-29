import { createReportRollbackFailure, type RollbackReportDeps } from "../dead-letters/rollbackDeadLetters.js";
import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import type { SeenServices } from "../seen-items/seenRuntimeFactory.js";
import { releaseTriggeredAlert } from "./priceAlertRepository.js";
import { createPriceAlertService, type PriceAlertServiceDeps } from "./priceAlertService.js";

export type PriceAlertRuntimeDeps = Pick<PriceAlertServiceDeps, "GuildModel" | "logger" | "formatPrice" | "sleepIfPositive" | "DISCORD_SEND_DELAY_MS">
  & RollbackReportDeps
  & { OP_UPDATE_OPTS: Record<string, unknown>; PRICE_ALERT_REARM_ABSENT_CYCLES: number };

export function createPriceAlertRuntime(
  deps: PriceAlertRuntimeDeps,
  resolveOutboundChannel: OutboundChannelResolver,
  seen: Pick<SeenServices, "disableDiscountsForChannelError">
) {
  const { GuildModel, logger, formatPrice, sleepIfPositive, DISCORD_SEND_DELAY_MS, OP_UPDATE_OPTS } = deps;
  return createPriceAlertService({
    GuildModel,
    logger,
    resolveOutboundChannel,
    disableDiscountsForChannelError: seen.disableDiscountsForChannelError,
    rollbackTriggeredAlert: (guildId, alert) => releaseTriggeredAlert(GuildModel, guildId, alert, OP_UPDATE_OPTS),
    formatPrice,
    sleepIfPositive,
    DISCORD_SEND_DELAY_MS,
    rearmAbsentCycles: deps.PRICE_ALERT_REARM_ABSENT_CYCLES,
    reportRollbackFailure: createReportRollbackFailure(deps)
  });
}
