"use strict";

import type { GameConfig } from "../../../config/configTypes.js";
import { steamGameInCatalog } from "../../../config/gameCatalog.js";
import type { CommandLogEnd } from "../../command-presentation/presentationContracts.js";
import { matchesGuildCommand } from "../../command-routing/commandMatch.js";
import type {
  ChatInputInteraction,
  StringOption
} from "../../command-routing/discordInteractionPorts.js";
import type { PriceValue } from "../../../shared/currencyTypes.js";
import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import type { DealInfo } from "../../../sources/sourceTypes.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import {
  buildPriceCheckEmbed,
  findComparableDeals,
  type SteamPriceData
} from "./priceCheckComparison.js";

import { incompleteStoresNote } from "../../notifications/discountRebaseline.js";
import { errorMessage } from "../../../shared/errors.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";

type DiscordInteraction = ChatInputInteraction<StringOption>;

interface PriceCheckDeps {
  enforceCooldown: (interaction: DiscordInteraction, command: string) => Promise<boolean>;
  startCommandLog: (interaction: DiscordInteraction, command: string, extra?: Record<string, unknown>) => CommandLogEnd;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: unknown): Promise<unknown>;
  searchSteamGameByName(query: string, currency: string): Promise<Array<{ id?: string | number; name?: string }>>;
  chooseBestSteamMatch(
    items: Array<{ id?: string | number; name?: string }>,
    query: string,
    options?: { forceGameOnly?: boolean }
  ): { id?: string | number; name?: string } | null;
  fetchSteamPriceDetails(appId: string | number, currency: string): Promise<SteamPriceData | null>;
  getDealsCacheData(currency: string): DealInfo[] | null;
  setDealsCache(currency: string, deals: DealInfo[]): void;
  fetchDeals(opts: { currency: string }): Promise<DealInfo[]>;
  getGuildSettings(guildId: string): Promise<GuildSettings | null>;
  formatPrice(value: PriceValue, currencyCode?: string | null): string;
  DEFAULT_CURRENCY: string;
  MessageFlags: { Ephemeral: number };
}

type PriceCheckContext = PriceCheckDeps;

function noComparableDealText(deals: readonly DealInfo[]): string | null {
  const storesNote = incompleteStoresNote(deals);
  return storesNote ? tr`Nu am gasit o oferta comparabila. ${storesNote}` : null;
}

function createPriceCheckInteractionHandler(deps: PriceCheckDeps) {
  const {
    enforceCooldown, startCommandLog, safeDefer, safeEdit, searchSteamGameByName,
    chooseBestSteamMatch, fetchSteamPriceDetails, getDealsCacheData, setDealsCache,
    fetchDeals, getGuildSettings, formatPrice, DEFAULT_CURRENCY
  } = deps;

  async function loadComparableDeals(currency: string): Promise<{ deals: DealInfo[]; failure: string | null }> {
    const cached = getDealsCacheData(currency);
    if (cached) return { deals: cached, failure: null };
    try {
      const deals = await fetchDeals({ currency });
      setDealsCache(currency, deals);
      return { deals, failure: null };
    } catch (err: unknown) {
      return { deals: [], failure: errorMessage(err) };
    }
  }

  async function handlePriceCheck(interaction: DiscordInteraction, games: readonly GameConfig[] = []): Promise<unknown> {
    const query = optionsOf(interaction, "price-check").text("joc").trim();
    if (!query) return interaction.reply?.({ content: tr`Eroare: trebuie sa specifici jocul.`, flags: deps.MessageFlags.Ephemeral });
    if (!(await enforceCooldown(interaction, "price-check"))) return undefined;
    const endLog = startCommandLog(interaction, "price-check", { query });
    await safeDefer(interaction);
    const guild = interaction.guild?.id ? await getGuildSettings(interaction.guild.id) : null;
    const currency = String(guild?.currency || DEFAULT_CURRENCY);
    await safeEdit(interaction, tr`Se incarca: compar pretul pentru **${query}**...`);
    try {
      const best = steamGameInCatalog(games, query)
        ?? chooseBestSteamMatch(await searchSteamGameByName(query, currency), query, { forceGameOnly: true });
      if (!best?.id) {
        endLog("not_found");
        return safeEdit(interaction, tr`Eroare: nu am gasit jocul \`${query}\` pe Steam.`);
      }
      const steamData = await fetchSteamPriceDetails(best.id, currency);
      if (!steamData) {
        endLog("no_details", { appId: best.id });
        return safeEdit(interaction, tr`Eroare: am gasit jocul pe Steam, dar pretul nu este disponibil.`);
      }
      const comparable = await loadComparableDeals(currency);
      const externalDeals = findComparableDeals(comparable.deals, query, steamData.name || best.name || query, best.id ?? "");
      endLog("ok", { appId: best.id, externalDeals: externalDeals.length, ...(comparable.failure ? { sourceFailure: comparable.failure } : {}) });
      const withoutDeals = comparable.failure ? tr`Nu am putut incarca sursele externe acum.` : noComparableDealText(comparable.deals);
      return safeEdit(interaction, {
        content: tr`OK: comparatia de pret este gata.`,
        embeds: [buildPriceCheckEmbed(query, best.id, steamData, externalDeals, currency, formatPrice, withoutDeals)]
      });
    } catch (err: unknown) {
      endLog("error", { errorMsg: errorMessage(err) });
      throw commandFailure(err, tr`Eroare: nu am putut face comparatia de pret acum.`);
    }
  }

  return { handlePriceCheck };
}

function isPriceCheckCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "price-check");
}

function buildPriceCheckCommandHandler(target: PriceCheckContext) {
  const handlers = createPriceCheckInteractionHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isPriceCheckCommand(interaction),
    handle: (interaction, games) => handlers.handlePriceCheck(interaction, games)
  };
  return { handlers, ...command };
}

export default {
  createPriceCheckInteractionHandler,
  buildCommandHandler: buildPriceCheckCommandHandler
};

export const PRICE_CHECK_HANDLER_KEYS = [
  "DEFAULT_CURRENCY",
  "MessageFlags",
  "chooseBestSteamMatch",
  "enforceCooldown",
  "fetchDeals",
  "fetchSteamPriceDetails",
  "formatPrice",
  "getDealsCacheData",
  "getGuildSettings",
  "safeDefer",
  "safeEdit",
  "searchSteamGameByName",
  "setDealsCache",
  "startCommandLog"
] as const;

export type PriceCheckKeysProof = Proven<ExactKeys<Parameters<typeof buildPriceCheckCommandHandler>[0], typeof PRICE_CHECK_HANDLER_KEYS>>;
