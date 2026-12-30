import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import type { SeenServices } from "../seen-items/seenRuntimeFactory.js";
import { createPriceAlertService, type PriceAlertServiceDeps } from "./priceAlertService.js";

export type PriceAlertRuntimeDeps = Pick<PriceAlertServiceDeps, "GuildModel" | "logger" | "formatPrice">
  & { PRICE_ALERT_REARM_ABSENT_CYCLES: number };

export function createPriceAlertRuntime(
  deps: PriceAlertRuntimeDeps,
  resolveOutboundChannel: OutboundChannelResolver,
  seen: Pick<SeenServices, "disableDiscountsForChannelError">
) {
  const { GuildModel, logger, formatPrice } = deps;
  return createPriceAlertService({
    GuildModel,
    logger,
    resolveOutboundChannel,
    disableDiscountsForChannelError: seen.disableDiscountsForChannelError,
    formatPrice,
    rearmAbsentCycles: deps.PRICE_ALERT_REARM_ABSENT_CYCLES
  });
}
