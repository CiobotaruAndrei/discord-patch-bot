import type { ExactKeys, Proven } from "../../shared/dependencyKeyContract.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { ActionRowComponent, ButtonComponent, ChainableEmbed } from "./presentationContracts.js";
import { createInteractionReplyHelpers } from "./interactionReplyHelpers.js";
import { createNotificationEmbeds } from "./notificationEmbeds.js";
import { createPaginationControls } from "./paginationControls.js";
import { createGameLookupCache } from "./gameLookupCache.js";
import type { ServerStatusSource } from "../../sources/gameServerStatus.js";
import { createGameStatusEmbeds } from "./gameStatusEmbeds.js";

type CommandUiDeps = {
  crypto: {
    randomBytes(size: number): { toString(encoding: BufferEncoding): string };
  };
  EmbedBuilder: new () => ChainableEmbed;
  ActionRowBuilder: new () => ActionRowComponent;
  ButtonBuilder: new () => ButtonComponent;
  ButtonStyle: { Primary: unknown; Secondary: unknown };
  ComponentType: { Button: unknown };
  MessageFlags: { Ephemeral: number };
  logger: LoggerFunction;
  checkUserCooldown(userId: unknown, command: string): { allowed: boolean; remainingMs?: number };
  COLORS: Record<string, number>;
  truncate(value: unknown, maxLen: number): string;
  DEFAULT_CURRENCY: string;
  formatPrice(value: unknown, currencyCode?: string): string;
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

export const COMMAND_PRESENTATION_KEYS = [
  "crypto", "EmbedBuilder", "ActionRowBuilder", "ButtonBuilder", "ButtonStyle", "ComponentType", "MessageFlags",
  "logger", "checkUserCooldown", "COLORS", "truncate", "DEFAULT_CURRENCY", "formatPrice", "COLLECTOR_TIMEOUT_MS",
  "MAX_FUZZY_SEARCH_INPUT", "fetchServerStatus"
] as const;

export type CommandPresentationKeysProof = Proven<ExactKeys<CommandUiDeps, typeof COMMAND_PRESENTATION_KEYS>>;
