import type { GameConfig } from "../../config/configTypes.js";
import { createAttachmentBytesReader } from "../../infra/http/attachmentBytes.js";
import type { CommandCacheSizes } from "../command-cache/commandCacheTypes.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { DealInfo, FetchResult } from "../../sources/sourceTypes.js";
import type { NotificationDiscordClient, OutboxDiscordClient } from "../notification-delivery/outboundChannel.js";
import type { DrainOutboxWorkerResult } from "../notification-delivery/outboxTypes.js";
import type { SlashCommandJson } from "../command-definitions/slashDefinitionTools.js";
import type { FindGameResult } from "../command-presentation/gameLookupCache.js";
import type { HelpEmbed } from "../command-handlers/helpInteractionHandler.js";
import type { Interaction } from "discord.js";
import type { CommandGame, InteractionRoute } from "../command-routing/commandHandler.js";
import { chatInputRoute } from "../command-routing/commandHandler.js";
import { dealPassesFilters, mapToObject, rotateAfter, toEntries } from "../../domain/deals/filtersCore.js";
import { normalizePendingDiscountArray, normalizePendingUpdateArray } from "../notifications/pendingQueueNormalization.js";

import type { MaybePromise } from "../../shared/utilities.js";
type GuildGameFilter = Pick<GuildSettings, "enabledGames">;

interface CommandRegistryContext {
  cleanCache?: () => void;
  getCacheSizes?: () => CommandCacheSizes;
  setGlobalCacheTtl?: (ms: number) => void;
  setUpdatesCache?: (data: FetchResult[] | null) => void;
  setDealsCache?: (currency: unknown, data: DealInfo[]) => void;
  checkForUpdates?: (client: NotificationDiscordClient, games: readonly GameConfig[], shouldAbort?: (() => boolean) | null) => Promise<void>;
  checkForDiscounts?: (client: NotificationDiscordClient, shouldAbort?: (() => boolean) | null) => Promise<void>;
  checkForDlcs?: (client: NotificationDiscordClient, games: readonly GameConfig[], shouldAbort?: (() => boolean) | null) => Promise<void>;
  checkForFutureReleases?: (client: NotificationDiscordClient, shouldAbort?: (() => boolean) | null) => Promise<void>;
  checkForDailyDigests?: (client: NotificationDiscordClient, games: readonly GameConfig[], shouldAbort?: (() => boolean) | null) => Promise<void>;
  checkForPersonalPriceAlerts?: (client: PrivateMessageClient, shouldAbort?: (() => boolean) | null) => Promise<void>;
  checkForYouTube?: (client: NotificationDiscordClient, shouldAbort?: (() => boolean) | null) => Promise<void>;
  refreshPlayerCountSnapshots?: (games: readonly GameConfig[], shouldAbort?: (() => boolean) | null, client?: NotificationDiscordClient | null) => Promise<{ refreshed: number; failed: number; milestones: number }>;
  refreshReviewTrendSnapshots?: (games: readonly GameConfig[], shouldAbort?: (() => boolean) | null) => Promise<{ refreshed: number; failed: number }>;
  drainOutbox?: (client: OutboxDiscordClient, shouldAbort?: () => boolean) => MaybePromise<DrainOutboxWorkerResult>;
  buildOptimizedGameList?: <G extends { key: string }>(allGames: readonly G[], subscribedGuilds: readonly GuildGameFilter[]) => readonly G[];
  registerSlashCommands?: (token: string, clientId: string) => Promise<void>;
  buildSlashCommandDefinitions?: () => SlashCommandJson[];
  handleInteraction?: (interaction: Interaction, games: readonly CommandGame[]) => Promise<unknown>;
  buildHelpEmbed?: () => HelpEmbed;
  findGameAndSuggestion?: (input: string, games: readonly GameConfig[]) => FindGameResult;
  getFindGameCacheSize?: () => number;
  clearFindGameCache?: () => void;
  formatUserError?: (err: unknown, fallback: string, code?: string) => string;
  canSendEmbeds?: (channel: unknown, botId: string) => boolean;
}

type RequiredCommandRegistryKey =
  | "cleanCache"
  | "getCacheSizes"
  | "setGlobalCacheTtl"
  | "setUpdatesCache"
  | "setDealsCache"
  | "checkForUpdates"
  | "checkForDiscounts"
  | "checkForDlcs"
  | "checkForFutureReleases"
  | "checkForDailyDigests"
  | "checkForPersonalPriceAlerts"
  | "checkForYouTube"
  | "refreshPlayerCountSnapshots"
  | "refreshReviewTrendSnapshots"
  | "drainOutbox"
  | "buildOptimizedGameList"
  | "registerSlashCommands"
  | "buildSlashCommandDefinitions"
  | "handleInteraction"
  | "buildHelpEmbed"
  | "findGameAndSuggestion"
  | "getFindGameCacheSize"
  | "clearFindGameCache"
  | "formatUserError"
  | "canSendEmbeds";

type RequiredCommandRegistry = {
  [K in RequiredCommandRegistryKey]: NonNullable<CommandRegistryContext[K]>;
};

import attachCommandCache, { COMMAND_CACHE_KEYS } from "../command-cache/commandCache.js";
import attachCommandPresentation from "../command-presentation/commandPresentation.js";
import attachNotifications from "../notifications/index.js";
import attachPlayerCountSnapshots, { PLAYER_COUNT_SNAPSHOT_KEYS } from "../player-count/playerCountSnapshotService.js";
import attachCachedSteamPlayerCount from "../player-count/cachedSteamPlayerCount.js";
import { pickDeclaredKeys } from "../../shared/dependencyKeyContract.js";
import { createReviewTrendSnapshotService, REVIEW_TREND_KEYS } from "../game-info/reviewTrendSnapshotService.js";
import { createDealPriceHistoryService, DEAL_PRICE_HISTORY_KEYS } from "../game-info/dealPriceHistoryService.js";
import { createReportRepository, REPORT_REPOSITORY_KEYS } from "../feedback/reportRepository.js";
import { mergeGuildGameAliases } from "../guild-config/gameAliasService.js";
import attachSlashCommandDefinitions, { SLASH_DEFINITIONS_KEYS } from "../command-definitions/slashCommandDefinitions.js";
import attachHelpInteractionHandler from "../command-handlers/helpInteractionHandler.js";
import attachCommandSnoozeGuard from "../command-snooze/commandSnoozeGuard.js";
import attachAdminCommandRouterGuard from "../admin-access/adminCommandRouterGuard.js";
import { createCommandHandlerDescriptors } from "./commandHandlerDescriptors.js";
import { assertExclusiveCommandOwnership } from "./commandOwnership.js";
import type { CommandOwnerCandidate } from "./commandOwnership.js";

import { PERSONAL_PRICE_ALERT_RUNTIME_KEYS, createPersonalPriceAlertRuntime, type PrivateMessageClient } from "../personal-alerts/personalPriceAlertRuntime.js";
import { inGuildLanguage } from "../../shared/language/guildLanguage.js";
import { loadGuildLanguage } from "../guild-config/guildLanguageLoading.js";
import { createCommandRuntimeDependencies } from "../command-runtime/commandRuntimeDependencies.js";
import type { CommandRuntimeDependencies, CommandRuntimeInput } from "../command-runtime/commandRuntimeDependencies.js";
type CommandRuntimeBootContext = CommandRuntimeDependencies["discord"] & CommandRuntimeDependencies["mongo"] & CommandRuntimeDependencies["sources"] & CommandRuntimeDependencies["platform"];

const PLAYER_COUNT_CACHE_TTL_SECONDS = 60;

function createAppServices(
  input: CommandRuntimeInput,
  overrides: Partial<CommandRuntimeBootContext> = {}
) {
  const dependencies = createCommandRuntimeDependencies(input);
  const baseRuntime = {
    ...dependencies.discord,
    ...dependencies.mongo,
    ...dependencies.sources,
    ...dependencies.platform,
    fetchAttachmentBytes: createAttachmentBytesReader(),
    ...overrides
  };
  const dealPrices = createDealPriceHistoryService(pickDeclaredKeys(baseRuntime, DEAL_PRICE_HISTORY_KEYS));
  const runtime = {
    ...baseRuntime,
    ...dealPrices,
    fetchDeals: async (options: { currency?: string; fromCron?: boolean }) => {
      const deals = await baseRuntime.fetchDeals(options);
      const currency = String(options.currency || baseRuntime.DEFAULT_CURRENCY);
      await dealPrices.recordDealPriceSnapshots(deals, currency).catch(error => {
        baseRuntime.logger("WARN", "DEAL_PRICE_HISTORY", "Snapshot-urile de pret nu au putut fi salvate", error);
      });
      return deals;
    }
  };
  const cache = { ...runtime, ...attachCommandCache.createCommandCache(pickDeclaredKeys(runtime, COMMAND_CACHE_KEYS)) };
  const filters = {
    ...cache,
    dealPassesFilters, normalizePendingUpdateArray, normalizePendingDiscountArray, toEntries, mapToObject, rotateAfter
  };
  const presentation = { ...filters, ...attachCommandPresentation.createCommandPresentation(filters) };
  const notifications = { ...presentation, ...attachNotifications.createNotificationRuntime(presentation) };
  const cachedFetchSteamCurrentPlayers = attachCachedSteamPlayerCount.createCachedSteamPlayerCount({
    fetchSteamCurrentPlayers: notifications.fetchSteamCurrentPlayers,
    cache: runtime.redisCache,
    ttlSeconds: PLAYER_COUNT_CACHE_TTL_SECONDS
  });
  const playerCounts = {
    ...notifications,
    ...attachPlayerCountSnapshots.createPlayerCountSnapshotService(
      pickDeclaredKeys({ ...notifications, fetchSteamCurrentPlayers: cachedFetchSteamCurrentPlayers }, PLAYER_COUNT_SNAPSHOT_KEYS)
    )
  };
  const personalAlerts = {
    ...playerCounts,
    ...createPersonalPriceAlertRuntime(pickDeclaredKeys(playerCounts, PERSONAL_PRICE_ALERT_RUNTIME_KEYS))
  };
  const reviewTrends = {
    ...personalAlerts,
    ...createReviewTrendSnapshotService(pickDeclaredKeys(personalAlerts, REVIEW_TREND_KEYS))
  };
  const reportRepository = createReportRepository(pickDeclaredKeys(reviewTrends, REPORT_REPOSITORY_KEYS));
  const feedback = {
    ...reviewTrends,
    ...reportRepository
  };
  const services = { ...feedback, ...attachSlashCommandDefinitions.createSlashCommandDefinitions(pickDeclaredKeys(feedback, SLASH_DEFINITIONS_KEYS)) };
  return {
    ...services,
    requireGuildAdmin: (interaction: Parameters<typeof attachAdminCommandRouterGuard.requireGuildAdminWithConfiguredAccess>[1]) =>
      attachAdminCommandRouterGuard.requireGuildAdminWithConfiguredAccess(services, interaction)
  };
}

export type CommandAppServices = ReturnType<typeof createAppServices>;

function buildCommandHandlerList(ctx: CommandAppServices): { commandHandlers: InteractionRoute[]; helpCommand: ReturnType<typeof attachHelpInteractionHandler.buildCommandHandler>; commandOwners: CommandOwnerCandidate[] } {
  const helpCommand = attachHelpInteractionHandler.buildCommandHandler(ctx);
  const descriptors = createCommandHandlerDescriptors();
  const built = descriptors.map(descriptor => ({
    descriptor,
    handler: descriptor.id === "help" ? chatInputRoute(helpCommand) : descriptor.buildFrom(ctx)
  }));
  const commandHandlers: InteractionRoute[] = built.map(entry => entry.handler);
  const commandOwners: CommandOwnerCandidate[] = built.map(entry => ({
    id: entry.descriptor.id,
    domain: entry.descriptor.domain,
    canHandle: interaction => entry.handler.canHandle(interaction)
  }));
  return { commandHandlers, helpCommand, commandOwners };
}

function createCommandRegistry(
  input: CommandRuntimeInput,
  overrides: Partial<CommandRuntimeBootContext> = {}
): RequiredCommandRegistry {
  const ctx = createAppServices(input, overrides);
  const { commandHandlers, helpCommand, commandOwners } = buildCommandHandlerList(ctx);
  assertExclusiveCommandOwnership(ctx.buildSlashCommandDefinitions(), commandOwners);

  async function dispatchCommand(interaction: Interaction, games: readonly CommandGame[]): Promise<unknown> {
    let resolvedGames = games;
    const guildId = interaction.guild?.id;
    if (typeof guildId === "string") {
      const settings = await ctx.getGuildSettings(guildId).catch(() => null);
      resolvedGames = mergeGuildGameAliases(games, settings);
    }
    for (const handler of commandHandlers) {
      if (handler.canHandle(interaction)) return handler.handle(interaction, resolvedGames);
    }
    return undefined;
  }

  const snoozeGuard = attachCommandSnoozeGuard.createCommandSnoozeGuard({
    getGuildSettings: ctx.getGuildSettings,
    MessageFlags: ctx.MessageFlags,
    logger: ctx.logger
  });
  const adminGuard = attachAdminCommandRouterGuard.createAdminCommandGuard({
    requireGuildAdmin: interaction => attachAdminCommandRouterGuard.requireGuildAdminWithConfiguredAccess(ctx, interaction)
  }, ctx);

  async function dispatchWithSnoozeGuard(interaction: Interaction, games: readonly CommandGame[]): Promise<unknown> {
    return interaction.isChatInputCommand()
      ? snoozeGuard.handleSnoozedCommand(interaction, games, dispatchCommand)
      : dispatchCommand(interaction, games);
  }

  async function handleInteraction(interaction: Interaction, games: readonly CommandGame[]): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (guildId) await loadGuildLanguage(ctx.getGuildSettings, guildId);
    return inGuildLanguage(guildId, () => routeInteraction(interaction, games));
  }

  async function routeInteraction(interaction: Interaction, games: readonly CommandGame[]): Promise<unknown> {
    if (interaction.isChatInputCommand() && attachAdminCommandRouterGuard.isAdminProtectedCommand(interaction)) {
      return adminGuard.handleAdminProtectedCommand(interaction, games, dispatchWithSnoozeGuard);
    }
    return dispatchWithSnoozeGuard(interaction, games);
  }

  return Object.freeze({
    cleanCache: ctx.cleanCache,
    getCacheSizes: ctx.getCacheSizes,
    setGlobalCacheTtl: ctx.setGlobalCacheTtl,
    setUpdatesCache: ctx.setUpdatesCache,
    setDealsCache: ctx.setDealsCache,
    checkForUpdates: ctx.checkForUpdates,
    checkForDiscounts: ctx.checkForDiscounts,
    checkForDlcs: ctx.checkForDlcs,
    checkForFutureReleases: ctx.checkForFutureReleases,
    checkForDailyDigests: ctx.checkForDailyDigests,
    checkForPersonalPriceAlerts: ctx.checkForPersonalPriceAlerts,
    checkForYouTube: ctx.checkForYouTube,
    refreshPlayerCountSnapshots: ctx.refreshPlayerCountSnapshots,
    refreshReviewTrendSnapshots: ctx.refreshReviewTrendSnapshots,
    drainOutbox: ctx.drainOutbox,
    buildOptimizedGameList: ctx.buildOptimizedGameList,
    registerSlashCommands: ctx.registerSlashCommands,
    buildSlashCommandDefinitions: ctx.buildSlashCommandDefinitions,
    handleInteraction,
    buildHelpEmbed: helpCommand.buildHelpEmbed,
    findGameAndSuggestion: ctx.findGameAndSuggestion,
    getFindGameCacheSize: ctx.getFindGameCacheSize,
    clearFindGameCache: ctx.clearFindGameCache,
    formatUserError: ctx.formatUserError,
    canSendEmbeds: ctx.canSendEmbeds
  });
}

const commandRegistryFactories = Object.freeze({ createCommandRegistry, createAppServices, buildCommandHandlerList });

export default commandRegistryFactories;
