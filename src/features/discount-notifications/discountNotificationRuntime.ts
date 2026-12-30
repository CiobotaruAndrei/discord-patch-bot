"use strict";

import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import type { SeenServices } from "../seen-items/seenRuntimeFactory.js";

import { transientErrorMessage } from "../notification-delivery/outboundChannel.js";
import { createDiscountNotificationService, type DiscountNotificationServiceDeps } from "./discountNotificationService.js";

type GeneratedDeps =
  | "persistFetchSnapshot"
  | "resolveOutboundChannel"
  | "canAnnounceDiscount"
  | "loadSeenDiscountHashes"
  | "seedSeenDiscounts"
  | "setSeenHashVersion"
  | "disableDiscountsForChannelError"
  | "transientErrorMessage"
  | "processGuildPriceAlerts";

export type DiscountNotificationRuntimeDeps = Omit<DiscountNotificationServiceDeps, GeneratedDeps>
  & { saveFetchSnapshot?: DiscountNotificationServiceDeps["persistFetchSnapshot"] };

export function createDiscountNotificationRuntime(
  deps: DiscountNotificationRuntimeDeps,
  resolveOutboundChannel: OutboundChannelResolver,
  seenRepository: SeenServices,
  processGuildPriceAlerts: DiscountNotificationServiceDeps["processGuildPriceAlerts"]
) {
  const {
    GuildModel, GuildDeadLetterModel, logger, DEFAULT_CURRENCY, runConcurrent,
    decodePendingDiscountSnapshot, fetchDeals, fetchSteamAppPrices, enrichDealData, readDealPriceHistory, dealHash,
    buildDealEmbed, getDealsCacheData, setDealsCache,
    saveFetchSnapshot, loadFetchSnapshot,
    normalizeCurrencyKey, normalizePendingDiscountArray, dealPassesFilters,
    DEALS_HISTORY_LIMIT, PENDING_DISCOUNT_MAX_ATTEMPTS, PENDING_DISCOUNT_GRACE_CYCLES,
    PENDING_DISCOUNTS_LIMIT, MAX_DEALS_PER_CYCLE, GUILD_PROCESS_CONCURRENCY
  } = deps;
  const {
    canAnnounceDiscount, seedSeenDiscounts, loadSeenDiscountHashes,
    disableDiscountsForChannelError, setSeenHashVersion
  } = seenRepository;

  return createDiscountNotificationService({
    GuildModel, GuildDeadLetterModel, logger, runConcurrent, resolveOutboundChannel,
    canAnnounceDiscount, loadSeenDiscountHashes, seedSeenDiscounts, setSeenHashVersion, disableDiscountsForChannelError,
    transientErrorMessage,
    normalizePendingDiscountArray, decodePendingDiscountSnapshot,
    normalizeCurrencyKey, dealPassesFilters, dealHash,
    fetchDeals, fetchSteamAppPrices, getDealsCacheData, setDealsCache, persistFetchSnapshot: saveFetchSnapshot, loadFetchSnapshot, enrichDealData, readDealPriceHistory, buildDealEmbed,
    processGuildPriceAlerts,
    DEFAULT_CURRENCY, DEALS_HISTORY_LIMIT,
    PENDING_DISCOUNT_MAX_ATTEMPTS, PENDING_DISCOUNT_GRACE_CYCLES,
    PENDING_DISCOUNTS_LIMIT, MAX_DEALS_PER_CYCLE,
    GUILD_PROCESS_CONCURRENCY
  });
}
