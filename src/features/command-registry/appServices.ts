import { dealPassesFilters, mapToObject, rotateAfter, toEntries } from "../../domain/deals/filtersCore.js";
import { createAttachmentBytesReader } from "../../infra/http/attachmentBytes.js";
import { buildFromServices } from "../../shared/serviceComposition.js";
import { createAccessCodeAttempts } from "../admin-access/accessCodeAttempts.js";
import attachAdminCommandRouterGuard from "../admin-access/adminCommandRouterGuard.js";
import commandCache from "../command-cache/commandCache.js";
import slashCommandDefinitions from "../command-definitions/slashCommandDefinitions.js";
import commandPresentation from "../command-presentation/commandPresentation.js";
import { createCommandRuntimeDependencies, type CommandRuntimeDependencies, type CommandRuntimeInput } from "../command-runtime/commandRuntimeDependencies.js";
import { createReportRepository } from "../feedback/reportRepository.js";
import { createDealPriceHistoryService } from "../game-info/dealPriceHistoryService.js";
import { createReviewTrendSnapshotService, reviewTrendPeriodicCheck } from "../game-info/reviewTrendSnapshotService.js";
import notificationsModule from "../notifications/index.js";
import { notificationPeriodicChecks } from "../notifications/notificationPeriodicChecks.js";
import { normalizePendingDiscountArray, normalizePendingUpdateArray } from "../notification-cycle/pendingQueueNormalization.js";
import { createPersonalPriceAlertRuntime, personalPriceAlertPeriodicCheck } from "../personal-alerts/personalPriceAlertRuntime.js";
import cachedSteamPlayerCount from "../player-count/cachedSteamPlayerCount.js";
import playerCountSnapshots, { playerCountPeriodicCheck } from "../player-count/playerCountSnapshotService.js";
import { assertDistinctServiceNames } from "./distinctServiceNames.js";

const PLAYER_COUNT_CACHE_TTL_SECONDS = 60;

function createPriceServices({ mongo, sources }: Pick<CommandRuntimeDependencies, "mongo" | "sources">) {
  const history = buildFromServices(createDealPriceHistoryService, mongo);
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
  const cache = buildFromServices(commandCache.createCommandCache, { ...discord, ...mongo });
  const presentation = buildFromServices(commandPresentation.createCommandPresentation, { ...discord, ...mongo, ...gameSources, ...cache });
  const notifications = buildFromServices(notificationsModule.createNotificationRuntime, { ...mongo, ...platform, ...gameSources, ...prices, ...cache, ...queues, ...presentation });
  const playerCounts = buildFromServices(playerCountSnapshots.createPlayerCountSnapshotService, {
    ...mongo,
    adminAlert: platform.adminAlert,
    fetchSteamCurrentPlayers: cachedSteamPlayerCount.createCachedSteamPlayerCount({
      fetchSteamCurrentPlayers: sources.fetchSteamCurrentPlayers,
      cache: platform.redisCache,
      ttlSeconds: PLAYER_COUNT_CACHE_TTL_SECONDS
    })
  });
  const personalAlerts = buildFromServices(createPersonalPriceAlertRuntime, { ...mongo, ...gameSources, ...prices, ...cache, ...notifications });
  const reviews = buildFromServices(createReviewTrendSnapshotService, { ...mongo, ...gameSources });
  const feedback = buildFromServices(createReportRepository, mongo);
  const definitions = buildFromServices(slashCommandDefinitions.createSlashCommandDefinitions, { ...discord, ...mongo });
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
