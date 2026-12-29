"use strict";
import { matchesGuildCommand, receivedSubcommand, subcommandOf } from "../../command-routing/commandMatch.js";

import type {
  AlwaysReplies,
  ChatInputInteraction,
  StringOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { LatestUpdatesHandlerDeps } from "./latestUpdatesHandler.js";
import type { LatestDealsHandlerDeps } from "./latestDealsHandler.js";
import type { LatestSingleHandlerDeps } from "./latestSingleHandler.js";
import type { PriceSearchHandlerDeps } from "./priceSearchHandler.js";

import { createLatestUpdatesHandler } from "./latestUpdatesHandler.js";
import { createLatestDealsHandler } from "./latestDealsHandler.js";
import { createLatestSingleHandler } from "./latestSingleHandler.js";
import { createPriceSearchHandler } from "./priceSearchHandler.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { tr } from "../../../shared/language/botLanguage.js";

type DiscordInteraction = ChatInputInteraction<SubcommandOption & StringOption> & AlwaysReplies;

type LatestContextDeps = LatestUpdatesHandlerDeps
  & LatestDealsHandlerDeps
  & LatestSingleHandlerDeps
  & PriceSearchHandlerDeps
  & { MessageFlags: { Ephemeral: number } };

type LatestContext = LatestContextDeps;

function createLatestInteractionHandler(deps: LatestContextDeps) {
  const latestUpdates = createLatestUpdatesHandler(deps);
  const latestDeals = createLatestDealsHandler(deps);
  const latestSingle = createLatestSingleHandler(deps);
  const priceSearch = createPriceSearchHandler(deps);

  async function handleLatestInteraction(interaction: DiscordInteraction, games: readonly GameConfig[]): Promise<unknown> {
    const sub = subcommandOf(interaction, "latest", ["updates", "reduceri", "update", "pret"]);
    if (sub === "updates") return latestUpdates.handleLatestUpdates(interaction, games);
    if (sub === "reduceri") return latestDeals.handleLatestDeals(interaction);
    if (sub === "update") return latestSingle.handleLatestSingle(interaction, games);
    if (sub === "pret") return priceSearch.handlePriceSearch(interaction, games);
    deps.logger("WARN", "LATEST_COMMAND", `Subcomanda /latest necunoscuta: ${receivedSubcommand(interaction)}`);
    return interaction.reply({
      content: tr`Eroare: Subcomanda \`/latest ${receivedSubcommand(interaction)}\` nu este recunoscuta.`,
      flags: deps.MessageFlags.Ephemeral
    }).catch(() => null);
  }

  return {
    handleLatestInteraction
  };
}

function isLatestCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "latest");
}


function buildLatestCommandHandler(target: LatestContext) {
  const handlers = createLatestInteractionHandler({
    logger: target.logger,
    enforceCooldown: target.enforceCooldown,
    startCommandLog: target.startCommandLog,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    getUpdatesCacheData: target.getUpdatesCacheData,
    setUpdatesCache: target.setUpdatesCache,
    getLatestForAllGames: target.getLatestForAllGames,
    getSystemTimes: target.getSystemTimes,
    saveSystemTime: target.saveSystemTime,
    smoothTime: target.smoothTime,
    getGuildSettings: target.getGuildSettings,
    buildUpdateEmbed: target.buildUpdateEmbed,
    handlePagination: target.handlePagination,
    ITEMS_PER_PAGE: target.ITEMS_PER_PAGE,
    getDealsCacheData: target.getDealsCacheData,
    setDealsCache: target.setDealsCache,
    fetchDeals: target.fetchDeals,
    loadFetchSnapshot: target.loadFetchSnapshot,
    decodePendingDiscountSnapshot: target.decodePendingDiscountSnapshot,
    decodeUpdateFetchSnapshot: target.decodeUpdateFetchSnapshot,
    enrichDealData: target.enrichDealData,
    dealPassesFilters: target.dealPassesFilters,
    buildDealEmbed: target.buildDealEmbed,
    DEFAULT_CURRENCY: target.DEFAULT_CURRENCY,
    MAX_DEALS: target.MAX_DEALS,
    findGameAndSuggestion: target.findGameAndSuggestion,
    executeFetchWithCircuitBreaker: target.executeFetchWithCircuitBreaker,
    cache: target.cache,
    cacheGetLRU: target.cacheGetLRU,
    cacheSetLRU: target.cacheSetLRU,
    CACHE_TTL_MS: target.CACHE_TTL_MS,
    SINGLE_CACHE_MAX_SIZE: target.SINGLE_CACHE_MAX_SIZE,
    MessageFlags: target.MessageFlags,
    searchSteamGameByName: target.searchSteamGameByName,
    chooseBestSteamMatch: target.chooseBestSteamMatch,
    fetchSteamPriceDetails: target.fetchSteamPriceDetails,
    extractSteamOfferEndDate: target.extractSteamOfferEndDate,
    buildSteamPriceEmbed: target.buildSteamPriceEmbed
  });

  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isLatestCommand(interaction),
    handle: (interaction, games) => handlers.handleLatestInteraction(interaction, games)
  };
  return { handlers, ...command };
}

export default { buildCommandHandler: buildLatestCommandHandler };

export const LATEST_HANDLER_KEYS = [
  "CACHE_TTL_MS",
  "DEFAULT_CURRENCY",
  "ITEMS_PER_PAGE",
  "MAX_DEALS",
  "MessageFlags",
  "SINGLE_CACHE_MAX_SIZE",
  "buildDealEmbed",
  "buildSteamPriceEmbed",
  "buildUpdateEmbed",
  "cache",
  "cacheGetLRU",
  "cacheSetLRU",
  "chooseBestSteamMatch",
  "dealPassesFilters",
  "enforceCooldown",
  "enrichDealData",
  "executeFetchWithCircuitBreaker",
  "extractSteamOfferEndDate",
  "fetchDeals",
  "fetchSteamPriceDetails",
  "findGameAndSuggestion",
  "getDealsCacheData",
  "getGuildSettings",
  "getLatestForAllGames",
  "getSystemTimes",
  "getUpdatesCacheData",
  "handlePagination",
  "loadFetchSnapshot",
  "logger",
  "safeDefer",
  "safeEdit",
  "saveSystemTime",
  "searchSteamGameByName",
  "setDealsCache",
  "setUpdatesCache",
  "smoothTime",
  "startCommandLog",
  "decodePendingDiscountSnapshot",
  "decodeUpdateFetchSnapshot"
] as const;

export type LatestKeysProof = Proven<ExactKeys<Parameters<typeof buildLatestCommandHandler>[0], typeof LATEST_HANDLER_KEYS>>;
