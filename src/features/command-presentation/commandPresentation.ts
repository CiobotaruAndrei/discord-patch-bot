import type { ComponentType } from "discord.js";
import type { PriceValue } from "../../shared/currencyTypes.js";
import type { ButtonBuilder, ButtonStyle } from "discord.js";
import type { CommandColors } from "../command-cache/runtimeLimits.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { ActionRowComponent, ChainableEmbed } from "./presentationContracts.js";
import { createInteractionReplyHelpers } from "./interactionReplyHelpers.js";
import { createNotificationEmbeds } from "./notificationEmbeds.js";
import { createPaginationControls } from "./paginationControls.js";
import { createGameLookupCache } from "./gameLookupCache.js";
import type { ServerStatusSource } from "../../sources/gameServerStatus.js";
import { createGameStatusEmbeds } from "./gameStatusEmbeds.js";

type CommandUiDeps = {
  crypto: {
    randomBytes: (size: number) => { toString: (encoding: BufferEncoding) => string };
  };
  EmbedBuilder: new () => ChainableEmbed;
  ActionRowBuilder: new () => ActionRowComponent;
  ButtonBuilder: new () => ButtonBuilder;
  ButtonStyle: { Primary: ButtonStyle.Primary; Secondary: ButtonStyle.Secondary };
  ComponentType: { Button: ComponentType.Button };
  MessageFlags: { Ephemeral: number };
  logger: LoggerFunction;
  checkUserCooldown: (userId: unknown, command: string) => { allowed: boolean; remainingMs?: number };
  COLORS: CommandColors;
  truncate: (value: unknown, maxLen: number) => string;
  DEFAULT_CURRENCY: string;
  formatPrice: (value: PriceValue, currencyCode?: string) => string;
  COLLECTOR_TIMEOUT_MS: number;
  MAX_FUZZY_SEARCH_INPUT: number;
  fetchServerStatus: ServerStatusSource["fetchServerStatus"];
};

function createCommandPresentation(deps: CommandUiDeps) {
  const {
    crypto, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
    ComponentType, MessageFlags, logger, checkUserCooldown, COLORS,
    truncate, DEFAULT_CURRENCY, formatPrice, COLLECTOR_TIMEOUT_MS,
    MAX_FUZZY_SEARCH_INPUT, fetchServerStatus
  } = deps;

  const replyHelpers = createInteractionReplyHelpers({ logger, checkUserCooldown, MessageFlags });
  const notificationEmbeds = createNotificationEmbeds({ EmbedBuilder, COLORS, truncate, DEFAULT_CURRENCY, formatPrice });
  const pagination = createPaginationControls({ crypto, ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType, MessageFlags, COLLECTOR_TIMEOUT_MS, logger });
  const gameLookup = createGameLookupCache({ MAX_FUZZY_SEARCH_INPUT });
  const statusEmbeds = createGameStatusEmbeds({ EmbedBuilder, COLORS, logger, fetchServerStatus, DEFAULT_CURRENCY, formatPrice });

  return {
    enforceCooldown: replyHelpers.enforceCooldown,
    startCommandLog: replyHelpers.startCommandLog,
    safeDefer: replyHelpers.safeDefer,
    safeEdit: replyHelpers.safeEdit,
    buildUpdateEmbed: notificationEmbeds.buildUpdateEmbed,
    buildDealEmbed: notificationEmbeds.buildDealEmbed,
    generateSessionId: pagination.generateSessionId,
    buildPaginationButtons: pagination.buildPaginationButtons,
    handlePagination: pagination.handlePagination,
    findGameAndSuggestion: gameLookup.findGameAndSuggestion,
    getFindGameCacheSize: gameLookup.getFindGameCacheSize,
    clearFindGameCache: gameLookup.clearFindGameCache,
    fetchGameStatus: statusEmbeds.fetchGameStatus,
    fetchGameStatusSummary: statusEmbeds.fetchGameStatusSummary,
    buildSteamPriceEmbed: statusEmbeds.buildSteamPriceEmbed
  };
}

const commandPresentation = { createCommandPresentation };

export default commandPresentation;
