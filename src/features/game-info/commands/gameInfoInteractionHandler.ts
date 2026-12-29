"use strict";

import type { CommandLogEnd } from "../../command-presentation/presentationContracts.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { isCommand, subcommandOf } from "../../command-routing/commandMatch.js";
import type { CommandName, SubcommandOf } from "../../command-catalog/commandPaths.js";
import { isOneOf } from "../../../shared/unknownValues.js";
import type {
  ChatInputInteraction,
  IntegerOption,
  InteractionGuildRef,
  NumberOption,
  OptionalSubcommandGroupOption,
  StringOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import type { CheerioAPI } from "cheerio";
import type { PriceValue } from "../../../shared/currencyTypes.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import type { DealInfo, SteamReviewData } from "../../../sources/sourceTypes.js";
import type { SteamAppDetailsSummary, SteamCurrentPlayersSummary, SteamLatestUpdateSizeSummary } from "../../../sources/sourceApis.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import type { DiscordEmbed } from "./gameInfoEmbeds.js";
import {
  buildBestDealsEmbed,
  buildCoopEmbed,
  buildCrossplayEmbed,
  buildEndingDealsEmbed,
  buildGameSizeEmbed,
  buildPlatformsEmbed,
  buildPlayerCountEmbed,
  buildReviewTrendEmbed,
  buildSystemRequirementsEmbed,
  buildTopActiveGamesEmbed,
  clampResultLimit,
  findExternalStores,
  selectTopActiveGames
} from "./gameInfoEmbeds.js";
import { createGameInfoLookupService } from "./gameInfoLookupService.js";
import type { PlayerCountHistoryPoint, PlayerCountRecord } from "../../player-count/playerCountSnapshotService.js";
import type { StoredReviewSnapshot } from "../reviewTrendSnapshotService.js";
import { assemblePlayerCount, assembleReviewTrend, assembleTopActive } from "../gameInfoDataAssembly.js";

import { incompleteStoresNote } from "../../notifications/discountRebaseline.js";
import { errorDetail, errorMessage } from "../../../shared/errors.js";
import ________shared_utilities from "../../../shared/utilities.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { tr } from "../../../shared/language/botLanguage.js";
const { mapWithConcurrency } = ________shared_utilities;

type SteamSearchCandidate = { id?: string | number; name?: string };

type InteractionReplyPayload = string | {
  content?: string;
  embeds?: DiscordEmbed[];
  flags?: number;
};

type DiscordInteraction = ChatInputInteraction<
  SubcommandOption & OptionalSubcommandGroupOption & StringOption & NumberOption & IntegerOption,
  InteractionGuildRef,
  InteractionReplyPayload
>;

interface GameInfoDeps {
  logger: LoggerFunction;
  enforceCooldown: (interaction: DiscordInteraction, command: string) => Promise<boolean>;
  startCommandLog: (interaction: DiscordInteraction, command: string, extra?: Record<string, string | number | boolean | null>) => CommandLogEnd;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: InteractionReplyPayload): Promise<object | null>;
  searchSteamGameByName(query: string, currency: string): Promise<SteamSearchCandidate[]>;
  chooseBestSteamMatch(items: SteamSearchCandidate[], query: string, options?: { forceGameOnly?: boolean }): SteamSearchCandidate | null;
  fetchSteamPriceDetails(appId: string | number, currency: string): Promise<SteamAppDetailsSummary | null>;
  fetchSteamCurrentPlayers(appId: string | number): Promise<SteamCurrentPlayersSummary>;
  fetchSteamLatestUpdateSize(appId: string | number): Promise<SteamLatestUpdateSizeSummary>;
  readPlayerCountSnapshots?(appIds: readonly (string | number)[]): Promise<Map<string, { appId: string; gameKey: string; playerCount: number; fetchedAt: Date }>>;
  readPlayerCountHistory?(appIds: readonly (string | number)[], since: Date): Promise<PlayerCountHistoryPoint[]>;
  readPlayerCountRecords?(appIds: readonly (string | number)[]): Promise<Map<string, PlayerCountRecord>>;
  fetchSteamReviewData(appId: string | number): Promise<SteamReviewData>;
  recordReviewTrendSnapshot?(appId: string | number, gameKey: string, review: SteamReviewData, at?: Date): Promise<boolean>;
  readReviewTrendHistory?(appId: string | number, since: Date): Promise<StoredReviewSnapshot[]>;
  getDealsCacheData(currency: string): DealInfo[] | null;
  setDealsCache(currency: string, deals: DealInfo[]): void;
  fetchDeals(opts: { currency: string }): Promise<DealInfo[]>;
  enrichDealData(deal: DealInfo, currency?: string): Promise<DealInfo>;
  getGuildSettings(guildId: string): Promise<GuildSettings | null>;
  formatPrice(value: PriceValue, currencyCode?: string | null): string;
  safeCheerioLoad(html: string): CheerioAPI;
  DEFAULT_CURRENCY: string;
  MessageFlags: { Ephemeral: number };
}

type GameInfoContext = GameInfoDeps;

const GAME_INFO_COMMANDS = ["best", "ending", "review-trend", "system", "player-count", "top"] as const satisfies readonly CommandName[];
const GAME_SUBCOMMANDS = ["crossplay", "platforms", "co-op", "size"] as const satisfies readonly SubcommandOf<"game">[];
type GameInfoKind = (typeof GAME_INFO_COMMANDS)[number] | (typeof GAME_SUBCOMMANDS)[number];

function gameInfoKind(interaction: unknown): GameInfoKind | null {
  if (isCommand(interaction, "game")) return subcommandOf(interaction, "game", GAME_SUBCOMMANDS);
  if (isCommand(interaction, "player-count") && !isCommand(interaction, "player-count game")) return null;
  return GAME_INFO_COMMANDS.find(name => isCommand(interaction, name)) ?? null;
}

const TOP_ACTIVE_PLAYER_COUNT_CONCURRENCY = 5;
const TOP_ACTIVE_CANDIDATE_CAP = 25;

function withNote(note: string, embed: DiscordEmbed): { content?: string; embeds: DiscordEmbed[] } {
  return note ? { content: note, embeds: [embed] } : { embeds: [embed] };
}

function createGameInfoInteractionHandler(deps: GameInfoDeps) {
  const {
    enforceCooldown, startCommandLog, safeDefer, safeEdit,
    fetchSteamReviewData, fetchSteamCurrentPlayers
  } = deps;

  const lookup = createGameInfoLookupService(deps);

  async function resolveCurrency(interaction: DiscordInteraction): Promise<string> {
    return lookup.resolveCurrency(interaction.options.getString("currency", false), interaction.guild?.id ?? null);
  }

  async function handleDealsCommand(interaction: DiscordInteraction, command: GameInfoKind): Promise<object | void | null> {
    const currency = await resolveCurrency(interaction);
    const limit = clampResultLimit(interaction.options.getInteger("numar", false));
    const deals = await lookup.loadDeals(currency);
    if (command === "best") {
      const budget = interaction.options.getNumber("buget", true);
      if (typeof budget !== "number" || !Number.isFinite(budget) || budget <= 0) {
        return safeEdit(interaction, tr`Eroare: \`buget\` trebuie sa fie un numar pozitiv.`);
      }
      return safeEdit(interaction, withNote(incompleteStoresNote(deals), buildBestDealsEmbed(deals, budget, currency, limit, deps.formatPrice)));
    }
    return safeEdit(interaction, withNote(incompleteStoresNote(deals), await buildEndingDealsEmbed(deps, deals, currency, limit)));
  }

  async function handleSteamInfoCommand(interaction: DiscordInteraction, kind: GameInfoKind, games: readonly GameConfig[]): Promise<object | void | null> {
    const query = String(interaction.options.getString(isOneOf(GAME_SUBCOMMANDS, kind) ? "joc" : "game", true) || "").trim();
    if (!query) return safeEdit(interaction, tr`Eroare: trebuie sa specifici jocul.`);
    const currency = await resolveCurrency(interaction);
    const resolved = await lookup.resolveSteam(query, currency, games);
    if (!resolved) return safeEdit(interaction, tr`Eroare: nu am gasit jocul \`${query}\` pe Steam.`);
    const { appId, details } = resolved;
    if (kind === "review-trend") {
      const { review, analysis } = await assembleReviewTrend(appId, query, {
        fetchReview: fetchSteamReviewData,
        readHistory: deps.readReviewTrendHistory,
        recordSnapshot: deps.recordReviewTrendSnapshot,
        now: () => new Date()
      });
      return safeEdit(interaction, { embeds: [buildReviewTrendEmbed(query, appId, details, review, analysis)] });
    }
    if (kind === "crossplay") return safeEdit(interaction, { embeds: [buildCrossplayEmbed(query, appId, details)] });
    if (kind === "co-op") return safeEdit(interaction, { embeds: [buildCoopEmbed(query, appId, details)] });
    if (kind === "system") return safeEdit(interaction, { embeds: [buildSystemRequirementsEmbed(query, appId, details, deps.safeCheerioLoad)] });
    if (kind === "size") {
      const latestUpdate = await deps.fetchSteamLatestUpdateSize(appId).catch(() => ({ size: null, title: null, publishedAt: null, sourceUrl: null }));
      return safeEdit(interaction, { embeds: [buildGameSizeEmbed(query, appId, details, deps.safeCheerioLoad, latestUpdate)] });
    }
    if (kind === "player-count") {
      const { players, stats, record } = await assemblePlayerCount(appId, {
        readFreshSnapshots: lookup.readFreshSnapshots,
        fetchCurrentPlayers: fetchSteamCurrentPlayers,
        readHistory: deps.readPlayerCountHistory,
        readRecords: deps.readPlayerCountRecords,
        now: () => new Date()
      });
      return safeEdit(interaction, { embeds: [buildPlayerCountEmbed(query, appId, details, players, stats, record)] });
    }
    const deals = await lookup.loadDeals(currency).catch((error: unknown) => {
      deps.logger("WARN", "GAME_INFO", "Ofertele pentru /game platforms nu au putut fi citite", { errorMsg: errorMessage(error) });
      return null;
    });
    const stores = findExternalStores(deals ?? [], query, details.name || query, appId);
    return safeEdit(interaction, withNote(
      deals ? incompleteStoresNote(deals) : tr`Magazinele din afara Steam nu au putut fi citite acum; lista de magazine poate fi incompleta.`,
      buildPlatformsEmbed(query, appId, details, stores)
    ));
  }

  async function handleTopActiveCommand(interaction: DiscordInteraction, games: readonly GameConfig[]): Promise<object | void | null> {
    const limit = clampResultLimit(interaction.options.getInteger("numar", false));
    const selectedGames = selectTopActiveGames(games);
    if (!selectedGames.length) {
      return safeEdit(interaction, tr`Eroare: nu am jocuri cunoscute cu Steam appId pentru player-count.`);
    }
    const { playerCounts, notChecked } = await assembleTopActive(selectedGames, {
      readFreshSnapshots: lookup.readFreshSnapshots,
      fetchCurrentPlayers: fetchSteamCurrentPlayers,
      mapWithConcurrency,
      onFetchFailed: (appId, error) =>
        deps.logger("WARN", "GAME_INFO", "Player count Steam esuat pentru un joc din top", { appId, error: errorMessage(error) }),
      candidateCap: TOP_ACTIVE_CANDIDATE_CAP,
      concurrency: TOP_ACTIVE_PLAYER_COUNT_CONCURRENCY
    });
    return safeEdit(interaction, { embeds: [buildTopActiveGamesEmbed(playerCounts, limit, notChecked)] });
  }

  async function handleGameInfo(interaction: DiscordInteraction, games: readonly GameConfig[] = []): Promise<object | void | null> {
    const kind = gameInfoKind(interaction);
    if (kind === null) return undefined;
    const command = isOneOf(GAME_SUBCOMMANDS, kind) ? `game ${kind}` : kind;
    if (!(await enforceCooldown(interaction, command))) return undefined;
    const endLog = startCommandLog(interaction, command);
    await safeDefer(interaction);
    try {
      const result = kind === "best" || kind === "ending"
        ? await handleDealsCommand(interaction, kind)
        : kind === "top"
          ? await handleTopActiveCommand(interaction, games)
        : await handleSteamInfoCommand(interaction, kind, games);
      endLog("ok");
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      deps.logger("WARN", "GAME_INFO", `Eroare la /${command}`, { errorMsg: msg });
      endLog("error", { errorMsg: msg });
      await safeEdit(interaction, tr`Eroare: nu am putut procesa comanda acum: ${errorMessage(err)}`);
      return handledCommandError(errorDetail(err));
    }
  }

  return { handleGameInfo };
}

function isGameInfoCommand(interaction: unknown): boolean {
  return gameInfoKind(interaction) !== null;
}

function buildGameInfoCommandHandler(target: GameInfoContext) {
  const handlers = createGameInfoInteractionHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: isGameInfoCommand,
    handle: async (interaction, games) => {
      try {
        return await handlers.handleGameInfo(interaction, games);
      } catch (err) {
        target.logger("ERROR", "GAME_INFO", "Eroare neasteptata in handler-ul de game info", { errorMsg: err instanceof Error ? err.message : String(err) });
        const payload = { content: tr`Eroare: nu am putut procesa comanda.`, flags: target.MessageFlags.Ephemeral };
        try {
          if ((interaction.deferred || interaction.replied) && typeof interaction.followUp === "function") await interaction.followUp(payload);
          else if (typeof interaction.reply === "function") await interaction.reply(payload);
        } catch {}
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

export default {
  createGameInfoInteractionHandler,
  buildBestDealsEmbed,
  buildEndingDealsEmbed,
  buildReviewTrendEmbed,
  buildCrossplayEmbed,
  buildPlatformsEmbed,
  buildCoopEmbed,
  buildSystemRequirementsEmbed,
  buildGameSizeEmbed,
  buildPlayerCountEmbed,
  buildTopActiveGamesEmbed,
  selectTopActiveGames,
  buildCommandHandler: buildGameInfoCommandHandler
};

export const GAME_INFO_HANDLER_KEYS = [
  "DEFAULT_CURRENCY",
  "MessageFlags",
  "chooseBestSteamMatch",
  "enforceCooldown",
  "enrichDealData",
  "fetchDeals",
  "fetchSteamCurrentPlayers",
  "fetchSteamLatestUpdateSize",
  "fetchSteamPriceDetails",
  "fetchSteamReviewData",
  "formatPrice",
  "getDealsCacheData",
  "getGuildSettings",
  "logger",
  "readPlayerCountHistory",
  "readPlayerCountRecords",
  "readPlayerCountSnapshots",
  "readReviewTrendHistory",
  "recordReviewTrendSnapshot",
  "safeCheerioLoad",
  "safeDefer",
  "safeEdit",
  "searchSteamGameByName",
  "setDealsCache",
  "startCommandLog"
] as const;

export type GameInfoKeysProof = Proven<ExactKeys<Parameters<typeof buildGameInfoCommandHandler>[0], typeof GAME_INFO_HANDLER_KEYS>>;
