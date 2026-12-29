"use strict";
import type { GameConfig } from "../../../config/configTypes.js";
import { steamGameInCatalog } from "../../../config/gameCatalog.js";
import type { CommandLogEnd } from "../../command-presentation/presentationContracts.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { matchesGuildCommand } from "../../command-routing/commandMatch.js";
import { createInteractionErrorPayload } from "../../command-routing/interactionErrorPayload.js";

import type {
  AlwaysReplies,
  ChatInputInteraction,
  InteractionUserRef,
  StringOption
} from "../../command-routing/discordInteractionPorts.js";
import type { CheerioAPI } from "cheerio";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import type { InteractionMessage } from "../../command-presentation/paginationTypes.js";
import type { NotificationMode } from "../../guild-config/notificationSettingsTypes.js";
import { fetchGameDlcs, STEAM_DLC_PAGE_LIMIT } from "../dlcSourceService.js";

import { errorMessage, errorDetail } from "../../../shared/errors.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { tr } from "../../../shared/language/botLanguage.js";

type DiscordInteraction = ChatInputInteraction<StringOption> & AlwaysReplies & { user?: InteractionUserRef };

type DlcCacheEntry = {
  dlcList: Array<{ name: string; price: string }>;
  title: string;
  appId: string | number;
  thumbUrl: string;
  totalExtracted: number;
};
type CacheEntry<T> = { data: T; expiresAt: number };
type DlcCache = Map<string, CacheEntry<DlcCacheEntry>>;

type SteamSearchItem = { id?: string | number; name?: string; type?: string };
type CurrencyConfig = { cc: string; symbol?: string };
type HttpRequestOptions = { headers?: Record<string, string>; timeout?: number };
type HttpResponse = { data: unknown };
type ChainableEmbed = {
  setColor(value: unknown): ChainableEmbed;
  setTitle(value: unknown): ChainableEmbed;
  setURL(value: unknown): ChainableEmbed;
  setThumbnail(value: unknown): ChainableEmbed;
  setDescription(value: unknown): ChainableEmbed;
  setFooter(value: unknown): ChainableEmbed;
};

type DlcDeclaredKeysDeps = {
  logger: LoggerFunction;
  enforceCooldown: (interaction: DiscordInteraction, command: string) => Promise<boolean>;
  startCommandLog: (interaction: DiscordInteraction, command: string, extra?: Record<string, unknown>) => CommandLogEnd;
  safeDefer: (interaction: DiscordInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: DiscordInteraction, payload: unknown) => Promise<InteractionMessage | null>;
  getGuildSettings: (guildId: string) => Promise<{ currency?: string } | null>;
  DEFAULT_CURRENCY: string;
  searchSteamGameByName: (query: string, currencyCode: string) => Promise<SteamSearchItem[]>;
  chooseBestSteamMatch: (items: SteamSearchItem[], query: string, options?: { forceGameOnly?: boolean }) => SteamSearchItem | null;
  fetchSteamPriceDetails: (appId: string | number, currencyCode: string) => Promise<{ header_image?: string } | null>;
  getCurrencyConfig: (code?: string) => CurrencyConfig;
  httpReq: (method: string, url: string, options?: HttpRequestOptions) => Promise<HttpResponse>;
  safeCheerioLoad: (html: unknown) => CheerioAPI;
  cache: { dlc: DlcCache };
  cacheGetLRU: <T>(map: Map<string, CacheEntry<T>>, key: string) => T | null;
  cacheSetLRU: <T>(map: Map<string, CacheEntry<T>>, key: string, data: T, ttlMs: number, maxSize: number) => void;
  CACHE_TTL_MS: number;
  DLC_CACHE_MAX_SIZE: number;
  DLC_ITEMS_PER_PAGE: number;
  truncate: (str: unknown, maxLen: number) => string;
  EmbedBuilder: new () => ChainableEmbed;
  COLORS: { DLC: number } & Record<string, number>;
  handlePagination: <TItem, TEmbed>(
    msg: InteractionMessage,
    authorId: string,
    prefix: string,
    items: TItem[],
    itemsPerPage: number,
    generateEmbedsFn: (page: number, totalP: number, mode: NotificationMode) => Promise<TEmbed[]> | TEmbed[],
    defaultMode?: NotificationMode
  ) => Promise<void>;
  MessageFlags: { Ephemeral: number };
};

type DlcContext = DlcDeclaredKeysDeps;

function createDlcInteractionHandler(deps: DlcDeclaredKeysDeps) {
  const {
    logger, enforceCooldown, startCommandLog, safeDefer, safeEdit,
    getGuildSettings, DEFAULT_CURRENCY,
    searchSteamGameByName, chooseBestSteamMatch, fetchSteamPriceDetails,
    getCurrencyConfig, httpReq, safeCheerioLoad,
    cache, cacheGetLRU, cacheSetLRU, CACHE_TTL_MS, DLC_CACHE_MAX_SIZE,
    DLC_ITEMS_PER_PAGE, truncate, EmbedBuilder, COLORS, handlePagination,
    MessageFlags
  } = deps;

  async function handleDlcInteraction(interaction: DiscordInteraction, games: readonly GameConfig[] = []): Promise<unknown> {
    const gameName = interaction.options.getString("joc");
    if (!gameName) return interaction.reply({ content: tr`Eroare: Trebuie sa specifici un joc.`, flags: MessageFlags.Ephemeral });
    if (!(await enforceCooldown(interaction, "dlc"))) return;
    const endLog = startCommandLog(interaction, "dlc", { query: gameName });
    await safeDefer(interaction);

    if (!interaction.guild) {
      return safeEdit(interaction, tr`Eroare: Comanda functioneaza doar pe servere.`);
    }
    const guild = await getGuildSettings(interaction.guild.id);
    const currency = guild?.currency || DEFAULT_CURRENCY;
    await safeEdit(interaction, tr`Se incarca: *Caut DLC-urile pentru **${gameName}**...*`);

    try {
      const known = steamGameInCatalog(games, gameName);
      const items = known ? [] : await searchSteamGameByName(gameName, currency);
      if (!known && !items?.length) {
        endLog("not_found");
        return safeEdit(interaction, tr`Eroare: Nu am gasit niciun rezultat pe Steam pentru "**${gameName}**".`);
      }
      const bestMatch = known ?? chooseBestSteamMatch(items, gameName, { forceGameOnly: true });
      if (!bestMatch?.id) {
        endLog("no_match");
        return safeEdit(interaction, tr`Eroare: Nu am putut selecta un joc valid de pe Steam.`);
      }

      const cacheKey = `${bestMatch.id}:${currency}`;
      let dlcData = cacheGetLRU(cache.dlc, cacheKey);
      if (dlcData === null) {
        const title = String(bestMatch.name || "");
        let gameDetails: { header_image?: string } | null = null;
        try { gameDetails = await fetchSteamPriceDetails(bestMatch.id, currency); }
        catch (err: unknown) { logger("WARN", "DLC_SEARCH", `Nu am putut prelua header_image pentru ${bestMatch.id}`, errorMessage(err)); }
        const thumbUrl = gameDetails?.header_image || `https://cdn.akamai.steamstatic.com/steam/apps/${bestMatch.id}/header.jpg`;
        const outcome = await fetchGameDlcs({ httpReq, safeCheerioLoad, logger }, bestMatch.id, getCurrencyConfig(currency).cc);
        if (outcome.status === "unavailable") {
          endLog("unavailable", { appId: bestMatch.id });
          return safeEdit(interaction, tr`Eroare: Pagina de Steam pentru **${title}** nu raspunde acum. Incearca din nou peste cateva minute.`);
        }
        if (outcome.status === "age-gate") {
          endLog("age_gate", { appId: bestMatch.id });
          return safeEdit(interaction, tr`Eroare: Pagina de Steam pentru **${title}** necesita verificare de varsta, iar botul nu o poate accesa direct.`);
        }

        if (outcome.status === "parse-error") {
          logger("WARN", "DLC_SEARCH", "Schema drift suspectat la pagina DLC", { appId: bestMatch.id, query: gameName });
          endLog("parse_error", { appId: bestMatch.id });
          return safeEdit(interaction, tr`Eroare: Structura paginii pentru **${title}** nu a putut fi interpretata.`);
        }
        const dlcList = outcome.dlcs;
        if (!dlcList.length) {
          endLog("no_dlc", { appId: bestMatch.id });
          return safeEdit(interaction, tr`Eroare: Jocul **${title}** nu are niciun DLC listat separat pe magazinul Steam.`);
        }
        dlcData = { dlcList: dlcList.slice(0, STEAM_DLC_PAGE_LIMIT), title, appId: bestMatch.id, thumbUrl, totalExtracted: dlcList.length };
        cacheSetLRU(cache.dlc, cacheKey, dlcData, CACHE_TTL_MS, DLC_CACHE_MAX_SIZE);
      }

      const { dlcList, title, appId, thumbUrl, totalExtracted } = dlcData;
      const msg = await safeEdit(interaction, tr`OK: Am gasit ${totalExtracted >= STEAM_DLC_PAGE_LIMIT ? tr`cel putin ` : ""}**${totalExtracted}** DLC-uri pentru **${title}**!`);
      const generateEmbeds = (page: number, totalP: number) => {
        const chunk = dlcList.slice(page * DLC_ITEMS_PER_PAGE, (page + 1) * DLC_ITEMS_PER_PAGE);
        const embed = new EmbedBuilder()
          .setColor(COLORS.DLC)
          .setTitle(truncate(tr`DLC-uri: ${title}`, 256))
          .setURL(`https://store.steampowered.com/app/${appId}`)
          .setThumbnail(thumbUrl);
        let desc = "";
        chunk.forEach((dlc, index) => {
          desc += tr`**${page * DLC_ITEMS_PER_PAGE + index + 1}. ${truncate(dlc.name, 100)}**\nPret: ${dlc.price || tr`Pret indisponibil`}\n\n`;
        });
        embed.setDescription(desc);
        embed.setFooter({ text: tr`Pagina ${page + 1}/${totalP} - Afisate: ${dlcList.length} / Extrase: ${totalExtracted}` });
        return [embed];
      };
      endLog("ok", { appId, dlcCount: totalExtracted });
      if (msg && interaction.user) {
        await handlePagination(msg, interaction.user.id, "dlc_cmd", dlcList, DLC_ITEMS_PER_PAGE, generateEmbeds, "detailed");
      }
    } catch (err: unknown) {
      endLog("error", { errorMsg: errorMessage(err) });
      logger("ERROR", "DLC_SEARCH", "Eroare la extragere DLC-uri", errorMessage(err));
      await safeEdit(interaction, tr`Eroare: A aparut o eroare la cautarea DLC-urilor. \`[ERR_DLC_GENERAL]\``);
      return handledCommandError(errorDetail(err));
    }
  }

  return { handleDlcInteraction };
}

function isDlcCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "dlc");
}

function buildDlcCommandHandler(target: DlcContext) {
  const handlers = createDlcInteractionHandler({
    logger: target.logger,
    enforceCooldown: target.enforceCooldown,
    startCommandLog: target.startCommandLog,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    getGuildSettings: target.getGuildSettings,
    DEFAULT_CURRENCY: target.DEFAULT_CURRENCY,
    searchSteamGameByName: target.searchSteamGameByName,
    chooseBestSteamMatch: target.chooseBestSteamMatch,
    fetchSteamPriceDetails: target.fetchSteamPriceDetails,
    getCurrencyConfig: target.getCurrencyConfig,
    httpReq: target.httpReq,
    safeCheerioLoad: target.safeCheerioLoad,
    cache: target.cache,
    cacheGetLRU: target.cacheGetLRU,
    cacheSetLRU: target.cacheSetLRU,
    CACHE_TTL_MS: target.CACHE_TTL_MS,
    DLC_CACHE_MAX_SIZE: target.DLC_CACHE_MAX_SIZE,
    DLC_ITEMS_PER_PAGE: target.DLC_ITEMS_PER_PAGE,
    truncate: target.truncate,
    EmbedBuilder: target.EmbedBuilder,
    COLORS: target.COLORS,
    handlePagination: target.handlePagination,
    MessageFlags: target.MessageFlags
  });

  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isDlcCommand(interaction),
    handle: async (interaction, games) => {
      const di = interaction;
      try {
        return await handlers.handleDlcInteraction(di, games);
      } catch (err: unknown) {
        target.logger?.("ERROR", "DLC_INTERACTION", "Eroare in handler-ul /dlc", errorDetail(err));
        const payload = createInteractionErrorPayload(target.MessageFlags);
        try {
          if ((di.deferred || di.replied) && typeof di.followUp === "function") {
            await di.followUp(payload);
          } else {
            await di.reply(payload);
          }
        } catch {  }
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

export default { createDlcInteractionHandler, buildCommandHandler: buildDlcCommandHandler };

export const DLC_HANDLER_KEYS = [
  "CACHE_TTL_MS",
  "COLORS",
  "DEFAULT_CURRENCY",
  "DLC_CACHE_MAX_SIZE",
  "DLC_ITEMS_PER_PAGE",
  "EmbedBuilder",
  "MessageFlags",
  "cache",
  "cacheGetLRU",
  "cacheSetLRU",
  "chooseBestSteamMatch",
  "enforceCooldown",
  "fetchSteamPriceDetails",
  "getCurrencyConfig",
  "getGuildSettings",
  "handlePagination",
  "httpReq",
  "logger",
  "safeCheerioLoad",
  "safeDefer",
  "safeEdit",
  "searchSteamGameByName",
  "startCommandLog",
  "truncate"
] as const;

export type DlcKeysProof = Proven<ExactKeys<Parameters<typeof buildDlcCommandHandler>[0], typeof DLC_HANDLER_KEYS>>;
