import { dealPassesFilters, mapToObject, rotateAfter, toEntries } from "../../domain/deals/filtersCore.js";
import { createAttachmentBytesReader } from "../../infra/http/attachmentBytes.js";
import { pickDeclaredKeys } from "../../shared/dependencyKeyContract.js";
import { createAccessCodeAttempts } from "../admin-access/accessCodeAttempts.js";
import attachAdminCommandRouterGuard from "../admin-access/adminCommandRouterGuard.js";
import commandCache, { COMMAND_CACHE_KEYS } from "../command-cache/commandCache.js";
import slashCommandDefinitions, { SLASH_DEFINITIONS_KEYS } from "../command-definitions/slashCommandDefinitions.js";
import commandPresentation, { COMMAND_PRESENTATION_KEYS } from "../command-presentation/commandPresentation.js";
import { createCommandRuntimeDependencies, type CommandRuntimeDependencies, type CommandRuntimeInput } from "../command-runtime/commandRuntimeDependencies.js";
import { createReportRepository, REPORT_REPOSITORY_KEYS } from "../feedback/reportRepository.js";
import { createDealPriceHistoryService, DEAL_PRICE_HISTORY_KEYS } from "../game-info/dealPriceHistoryService.js";
import { createReviewTrendSnapshotService, REVIEW_TREND_KEYS, reviewTrendPeriodicCheck } from "../game-info/reviewTrendSnapshotService.js";
import notificationsModule from "../notifications/index.js";
import { notificationPeriodicChecks } from "../notifications/notificationPeriodicChecks.js";
import { NOTIFICATION_RUNTIME_KEYS } from "../notifications/notificationRuntimeContracts.js";
import { normalizePendingDiscountArray, normalizePendingUpdateArray } from "../notification-cycle/pendingQueueNormalization.js";
import { createPersonalPriceAlertRuntime, PERSONAL_PRICE_ALERT_RUNTIME_KEYS, personalPriceAlertPeriodicCheck } from "../personal-alerts/personalPriceAlertRuntime.js";
import cachedSteamPlayerCount from "../player-count/cachedSteamPlayerCount.js";
import playerCountSnapshots, { PLAYER_COUNT_SNAPSHOT_KEYS, playerCountPeriodicCheck } from "../player-count/playerCountSnapshotService.js";
import { assertDistinctServiceNames } from "./distinctServiceNames.js";

const PLAYER_COUNT_CACHE_TTL_SECONDS = 60;

function createPriceServices({ mongo, sources }: Pick<CommandRuntimeDependencies, "mongo" | "sources">) {
  const history = createDealPriceHistoryService(pickDeclaredKeys(mongo, DEAL_PRICE_HISTORY_KEYS));
  return {
    ...history,
    fetchDeals: async (options: { currency?: string; fromCron?: boolean }) => {
      const deals = await sources.fetchDeals(options);
      const currency = String(options.currency || mongo.DEFAULT_CURRENCY);
      await history.recordDealPriceSnapshots(deals, currency).catch(error => {
        mongo.logger("WARN", "DEAL_PRICE_HISTORY", "Snapshot-urile de pret nu au putut fi salvate", error);
      });
      return deals;
    }
  };
}

export function createServiceGroups(input: CommandRuntimeInput) {
  const { discord, mongo, sources, platform } = createCommandRuntimeDependencies(input);
  const { fetchDeals: _storeDealsWithoutHistory, ...gameSources } = sources;
  const queues = { dealPassesFilters, normalizePendingUpdateArray, normalizePendingDiscountArray, toEntries, mapToObject, rotateAfter };
  const prices = createPriceServices({ mongo, sources });
  const cache = commandCache.createCommandCache(pickDeclaredKeys({ ...discord, ...mongo }, COMMAND_CACHE_KEYS));
  const presentation = commandPresentation.createCommandPresentation(
    pickDeclaredKeys({ ...discord, ...mongo, ...gameSources, ...cache }, COMMAND_PRESENTATION_KEYS)
  );
  const notifications = notificationsModule.createNotificationRuntime(
    pickDeclaredKeys({ ...mongo, ...platform, ...gameSources, ...prices, ...cache, ...queues, ...presentation }, NOTIFICATION_RUNTIME_KEYS)
  );
  const playerCounts = playerCountSnapshots.createPlayerCountSnapshotService(pickDeclaredKeys({
    ...mongo,
    adminAlert: platform.adminAlert,
    fetchSteamCurrentPlayers: cachedSteamPlayerCount.createCachedSteamPlayerCount({
      fetchSteamCurrentPlayers: sources.fetchSteamCurrentPlayers,
      cache: platform.redisCache,
      ttlSeconds: PLAYER_COUNT_CACHE_TTL_SECONDS
    })
  }, PLAYER_COUNT_SNAPSHOT_KEYS));
  const personalAlerts = createPersonalPriceAlertRuntime(
    pickDeclaredKeys({ ...mongo, ...gameSources, ...prices, ...cache, ...notifications }, PERSONAL_PRICE_ALERT_RUNTIME_KEYS)
  );
  const reviews = createReviewTrendSnapshotService(pickDeclaredKeys({ ...mongo, ...gameSources }, REVIEW_TREND_KEYS));
  const feedback = createReportRepository(pickDeclaredKeys(mongo, REPORT_REPOSITORY_KEYS));
  const definitions = slashCommandDefinitions.createSlashCommandDefinitions(pickDeclaredKeys({ ...discord, ...mongo }, SLASH_DEFINITIONS_KEYS));
  const accessCodeAttempts = createAccessCodeAttempts();
  const access = {
    accessCodeAttempts,
    requireGuildAdmin: (interaction: Parameters<typeof attachAdminCommandRouterGuard.requireGuildAdminWithConfiguredAccess>[1]) =>
      attachAdminCommandRouterGuard.requireGuildAdminWithConfiguredAccess({ ...discord, ...mongo, accessCodeAttempts }, interaction)
  };
  const attachments = { fetchAttachmentBytes: createAttachmentBytesReader() };
  const schedule = {
    periodicChecks: [
      ...notificationPeriodicChecks(notifications),
      personalPriceAlertPeriodicCheck(personalAlerts),
      playerCountPeriodicCheck(playerCounts),
      reviewTrendPeriodicCheck(reviews)
    ]
  };
  return {
    discord, mongo, sources: gameSources, platform, queues, prices, cache, presentation, notifications,
    playerCounts, personalAlerts, reviews, feedback, definitions, access, attachments, schedule
  };
}

export function createAppServices(input: CommandRuntimeInput) {
  const groups = createServiceGroups(input);
  assertDistinctServiceNames(groups);
  return {
    ...groups.discord, ...groups.mongo, ...groups.sources, ...groups.platform, ...groups.queues, ...groups.prices,
    ...groups.cache, ...groups.presentation, ...groups.notifications, ...groups.playerCounts, ...groups.personalAlerts,
    ...groups.reviews, ...groups.feedback, ...groups.definitions, ...groups.access, ...groups.attachments, ...groups.schedule
  };
}

export type CommandAppServices = ReturnType<typeof createAppServices>;
