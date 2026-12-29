"use strict";

import type { OutboundChannelResolver } from "../notification-outbox/outboxRuntimeFactory.js";
import type { SeenServices } from "../seen-items/seenRuntimeFactory.js";
import { createReportRollbackFailure, type RollbackReportDeps } from "../dead-letters/rollbackDeadLetters.js";

import { isPermanentDiscordError, transientErrorMessage } from "../notification-delivery/outboundChannel.js";
import { createDiscountNotificationService, type DiscountNotificationServiceDeps } from "./discountNotificationService.js";

type GeneratedDeps =
  | "persistFetchSnapshot"
  | "reportRollbackFailure"
  | "resolveOutboundChannel"
  | "claimSeenDiscount"
  | "rollbackSeenDiscount"
  | "loadSeenDiscountHashes"
  | "seedSeenDiscounts"
  | "setSeenHashVersion"
  | "disableDiscountsForChannelError"
  | "isPermanentDiscordError"
  | "transientErrorMessage"
  | "processGuildPriceAlerts";

export type DiscountNotificationRuntimeDeps = Omit<DiscountNotificationServiceDeps, GeneratedDeps>
  & RollbackReportDeps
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
    normalizeCurrencyKey, normalizePendingDiscountArray, dealPassesFilters, sleepIfPositive,
    DEALS_HISTORY_LIMIT, PENDING_DISCOUNT_MAX_ATTEMPTS, PENDING_DISCOUNT_GRACE_CYCLES,
    PENDING_DISCOUNTS_LIMIT, MAX_DEALS_PER_CYCLE, DISCORD_SEND_DELAY_MS, GUILD_PROCESS_CONCURRENCY
  } = deps;
  const {
    claimSeenDiscount, rollbackSeenDiscount, seedSeenDiscounts, loadSeenDiscountHashes,
    disableDiscountsForChannelError, setSeenHashVersion
  } = seenRepository;
  const reportRollbackFailure = createReportRollbackFailure(deps);

  return createDiscountNotificationService({
    GuildModel, GuildDeadLetterModel, logger, runConcurrent, resolveOutboundChannel,
    claimSeenDiscount, rollbackSeenDiscount, loadSeenDiscountHashes, seedSeenDiscounts, setSeenHashVersion, disableDiscountsForChannelError, reportRollbackFailure,
    isPermanentDiscordError, transientErrorMessage,
    normalizePendingDiscountArray, decodePendingDiscountSnapshot,
    normalizeCurrencyKey, dealPassesFilters, dealHash,
    fetchDeals, fetchSteamAppPrices, getDealsCacheData, setDealsCache, persistFetchSnapshot: saveFetchSnapshot, loadFetchSnapshot, enrichDealData, readDealPriceHistory, buildDealEmbed,
    sleepIfPositive, processGuildPriceAlerts,
    DEFAULT_CURRENCY, DEALS_HISTORY_LIMIT,
    PENDING_DISCOUNT_MAX_ATTEMPTS, PENDING_DISCOUNT_GRACE_CYCLES,
    PENDING_DISCOUNTS_LIMIT, MAX_DEALS_PER_CYCLE,
    DISCORD_SEND_DELAY_MS, GUILD_PROCESS_CONCURRENCY
  });
}
