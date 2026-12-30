import type { ExactKeys, Proven } from "../../shared/dependencyKeyContract.js";
import type { DailyDigestRuntimeDeps } from "../daily-digest/dailyDigestRuntime.js";
import type { DiscountNotificationRuntimeDeps } from "../discount-notifications/discountNotificationRuntime.js";
import type { DlcNotificationRuntimeDeps } from "../dlc/dlcNotificationRuntime.js";
import type { FutureReleaseNotificationRuntimeDeps } from "../future-release/futureReleaseNotificationRuntime.js";
import type { OutboxServicesDeps } from "../notification-outbox/outboxRuntimeFactory.js";
import type { PersonalPriceAlertModelLike } from "../personal-alerts/personalPriceAlertRepository.js";
import type { PriceAlertRuntimeDeps } from "../price-alerts/priceAlertRuntime.js";
import type { SeenRepositoryDeps } from "../seen-items/seenRepository.js";
import type { UpdateNotificationRuntimeDeps } from "../update-notifications/updateNotificationRuntime.js";
import type { YouTubeNotificationRuntimeDeps } from "../youtube/youtubeNotificationRuntime.js";

export type NotificationsRuntimeDeps = OutboxServicesDeps
  & { PersonalPriceAlertModel: PersonalPriceAlertModelLike }
  & SeenRepositoryDeps
  & UpdateNotificationRuntimeDeps
  & DiscountNotificationRuntimeDeps
  & PriceAlertRuntimeDeps
  & DlcNotificationRuntimeDeps
  & DailyDigestRuntimeDeps
  & FutureReleaseNotificationRuntimeDeps
  & YouTubeNotificationRuntimeDeps;

export const NOTIFICATION_RUNTIME_KEYS = [
  "DEALS_HISTORY_LIMIT", "DEFAULT_CURRENCY", "FETCH_CONCURRENCY", "GUILD_PROCESS_CONCURRENCY",
  "GuildDeadLetterModel", "GuildFutureReleaseModel", "GuildModel", "GuildSeenDiscountModel", "GuildSeenDlcModel",
  "GuildSeenUpdateModel", "GuildSeenYoutubeModel", "GuildYoutubeErrorModel", "GuildYoutubeStateModel",
  "MAX_DEALS_PER_CYCLE", "MAX_UPDATES_PER_CYCLE", "NotificationOutboxModel", "NotificationOutboxSentModel",
  "OP_UPDATE_OPTS", "PENDING_DISCOUNTS_LIMIT", "PENDING_DISCOUNT_GRACE_CYCLES", "PENDING_DISCOUNT_MAX_ATTEMPTS",
  "PENDING_UPDATES_PER_GAME_LIMIT", "PENDING_UPDATE_MAX_AGE_MS", "PENDING_UPDATE_MAX_ATTEMPTS",
  "PRICE_ALERT_REARM_ABSENT_CYCLES", "PersonalPriceAlertModel", "SEEN_PER_GAME_LIMIT", "adminAlert", "buildDealEmbed", "buildUpdateEmbed",
  "canSendEmbeds", "findSteamGame", "dealHash", "dealPassesFilters", "decodePendingDiscountSnapshot",
  "decodeUpdateFetchSnapshot", "enrichDealData", "env", "fetchDeals", "fetchSteamAppPrices", "fetchSteamPriceDetails",
  "formatPrice", "getDealsCacheData", "getLatestForAllGames", "loadFetchSnapshot", "logger", "mapToObject",
  "normalizeCurrencyKey", "normalizePendingDiscountArray", "normalizePendingUpdateArray",
  "readDealPriceHistory", "rotateAfter", "runConcurrent", "fetchGameDlcs", "fetchYouTubeFeed", "fetchYouTubeVideoMetadata",
  "saveFetchSnapshot", "setDealsCache", "setUpdatesCache", "toEntries",
  "withMongoRetry"
] as const;

export type NotificationRuntimeKeysProof = Proven<ExactKeys<NotificationsRuntimeDeps, typeof NOTIFICATION_RUNTIME_KEYS>>;
