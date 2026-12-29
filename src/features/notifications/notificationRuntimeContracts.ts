"use strict";

import type { ExactKeys, Proven } from "../../shared/dependencyKeyContract.js";
import type { GuildCountModel, GuildExistsModel, GuildFindModel, GuildWriteModel } from "../guild-config/guildDocumentWrites.js";
import type { TextPerLanguage } from "../../shared/language/botLanguage.js";
import type { PriceValue } from "../../shared/currencyTypes.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { SeenRepositoryDeps } from "./seenRepository.js";
import type { UpdateNotificationServiceDeps } from "./updateNotificationService.js";
import type { DiscountNotificationServiceDeps } from "./discountNotificationService.js";
import type { OutboxRuntimeDeps } from "./notificationOutbox.js";
import type { SourceRegistryApi } from "../../sources/sourceRegistry.js";
import type { YouTubeRepositoryDeps } from "../youtube/youtubeRepository.js";
import type { ReportRollbackFailure } from "../notification-delivery/rollbackReporter.js";
import type { FutureReleaseStateModel } from "./futureReleaseStateReader.js";
import type { FutureReleaseGuildDoc } from "./futureReleaseNotificationService.js";
import type { YoutubeSliceReaderModel } from "../youtube/youtubeStateReader.js";

import type { PendingDeliveryModelLike } from "../youtube/youtubePendingDeliveries.js";

type GeneratedUpdateDeps =
  | "persistFetchSnapshot"
  | "reportRollbackFailure"
  | "resolveOutboundChannel"
  | "claimSeenUpdate"
  | "rollbackSeenUpdate"
  | "seedSeenUpdates"
  | "loadSeenUpdates"
  | "setSeenHashVersion"
  | "disableUpdatesForChannelError"
  | "isPermanentDiscordError"
  | "transientErrorMessage";

type GeneratedDiscountDeps =
  | "persistFetchSnapshot"
  | "reportRollbackFailure"
  | "resolveOutboundChannel"
  | "claimSeenDiscount"
  | "rollbackSeenDiscount"
  | "loadSeenDiscountHashes"
  | "seedSeenDiscounts"
  | "setSeenHashVersion"
  | "disableDiscountsForChannelError"
  | "rollbackTriggeredAlert"
  | "isPermanentDiscordError"
  | "transientErrorMessage"
  | "processGuildPriceAlerts";

export type NotificationsRuntimeDeps = SeenRepositoryDeps
  & Omit<UpdateNotificationServiceDeps, GeneratedUpdateDeps>
  & Omit<DiscountNotificationServiceDeps, GeneratedDiscountDeps>
  & {
    env: RuntimeEnv;
    GuildModel: GuildCountModel & GuildExistsModel & GuildFindModel<FutureReleaseGuildDoc> & GuildWriteModel;
    canSendEmbeds(channel: unknown, botId: string): boolean;
    formatPrice(value: PriceValue, currencyCode?: string | null): string;
    saveFetchSnapshot?: (id: string, payload: unknown) => Promise<void>;
    NotificationOutboxModel: OutboxRuntimeDeps["NotificationOutboxModel"];
    NotificationOutboxSentModel: OutboxRuntimeDeps["NotificationOutboxSentModel"];
    GuildSeenYoutubeModel: YouTubeRepositoryDeps["GuildSeenYoutubeModel"] & PendingDeliveryModelLike;
    GuildFutureReleaseModel: FutureReleaseStateModel;
    GuildYoutubeStateModel: YoutubeSliceReaderModel;
    GuildYoutubeErrorModel: YouTubeRepositoryDeps["GuildYoutubeErrorModel"];
    GuildDeadLetterModel: UpdateNotificationServiceDeps["GuildDeadLetterModel"];
    httpReq: SourceRegistryApi["httpReq"];
    safeCheerioLoad: SourceRegistryApi["safeCheerioLoad"];
    searchSteamGameByName: SourceRegistryApi["searchSteamGameByName"];
    chooseBestSteamMatch: SourceRegistryApi["chooseBestSteamMatch"];
    fetchSteamPriceDetails: SourceRegistryApi["fetchSteamPriceDetails"];
    FETCH_CONCURRENCY: number;
    PRICE_ALERT_REARM_ABSENT_CYCLES: number;
    adminAlert?: (kind: string, title: TextPerLanguage, body: unknown, guildId?: string, subject?: string) => Promise<unknown>;
  };

export function createReportRollbackFailure(deps: Pick<NotificationsRuntimeDeps, "GuildDeadLetterModel" | "logger" | "adminAlert">): ReportRollbackFailure {
  return async (context, error) => {
    const message = error instanceof Error ? error.message : String(error);
    await deps.GuildDeadLetterModel.insertMany([{
      guildId: context.guildId,
      kind: context.kind,
      itemId: context.itemId,
      title: "Rollback reconciliation required",
      reason: message,
      attempts: 1,
      failedAt: new Date()
    }], { ordered: false }).catch(persistError => {
      deps.logger("WARN", "ROLLBACK", `Persistarea reconcilierii rollback a esuat pentru ${context.kind}/${context.itemId}`, persistError);
    });
    await deps.adminAlert?.(
      `rollback-failed:${context.kind}`,
      "Rollback deduplicare esuat",
      `${context.kind} ${context.itemId} (guild ${context.guildId}): ${message}`,
      context.guildId
    )?.catch(() => undefined);
  };
}

export const NOTIFICATION_RUNTIME_KEYS = [
  "DEALS_HISTORY_LIMIT", "DEFAULT_CURRENCY", "DISCORD_SEND_DELAY_MS", "FETCH_CONCURRENCY", "GUILD_PROCESS_CONCURRENCY",
  "GuildDeadLetterModel", "GuildFutureReleaseModel", "GuildModel", "GuildSeenDiscountModel", "GuildSeenDlcModel",
  "GuildSeenUpdateModel", "GuildSeenYoutubeModel", "GuildYoutubeErrorModel", "GuildYoutubeStateModel",
  "MAX_DEALS_PER_CYCLE", "MAX_UPDATES_PER_CYCLE", "NotificationOutboxModel", "NotificationOutboxSentModel",
  "OP_UPDATE_OPTS", "PENDING_DISCOUNTS_LIMIT", "PENDING_DISCOUNT_GRACE_CYCLES", "PENDING_DISCOUNT_MAX_ATTEMPTS",
  "PENDING_UPDATES_PER_GAME_LIMIT", "PENDING_UPDATE_MAX_AGE_MS", "PENDING_UPDATE_MAX_ATTEMPTS",
  "PRICE_ALERT_REARM_ABSENT_CYCLES", "SEEN_PER_GAME_LIMIT", "adminAlert", "buildDealEmbed", "buildUpdateEmbed",
  "canSendEmbeds", "chooseBestSteamMatch", "dealHash", "dealPassesFilters", "decodePendingDiscountSnapshot",
  "decodeUpdateFetchSnapshot", "enrichDealData", "env", "fetchDeals", "fetchSteamAppPrices", "fetchSteamPriceDetails",
  "formatPrice", "getDealsCacheData", "getLatestForAllGames", "httpReq", "loadFetchSnapshot", "logger", "mapToObject",
  "normalizeCurrencyKey", "normalizePendingDiscountArray", "normalizePendingUpdateArray",
  "readDealPriceHistory", "rotateAfter", "runConcurrent", "safeCheerioLoad",
  "saveFetchSnapshot", "searchSteamGameByName", "setDealsCache", "setUpdatesCache", "sleepIfPositive", "toEntries",
  "withMongoRetry"
] as const;

export type NotificationRuntimeKeysProof = Proven<ExactKeys<NotificationsRuntimeDeps, typeof NOTIFICATION_RUNTIME_KEYS>>;
