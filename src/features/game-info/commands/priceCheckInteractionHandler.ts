"use strict";

import type { DiscordReplyPayload } from "../../../shared/discordReplyPayload.js";
import type { CommandCooldown, CommandLog, CommandReplies } from "../../command-presentation/presentationContracts.js";
import type { GuildSettingsReader } from "../../guild-config/guildSettingsTypes.js";
import { cachedDeals } from "../../command-cache/cachedDeals.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { SteamSourceApi } from "../../../sources/sourceApis.js";
import { matchesGuildCommand } from "../../command-routing/commandMatch.js";
import type {
  ChatInputInteraction,
  StringOption
} from "../../command-routing/discordInteractionPorts.js";
import type { PriceValue } from "../../../shared/currencyTypes.js";
import type { DealInfo } from "../../../sources/sourceTypes.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import {
  buildPriceCheckEmbed,
  findComparableDeals,
  type SteamPriceData
} from "./priceCheckComparison.js";

import { incompleteStoresNote } from "../../discount-notifications/discountRebaseline.js";
import { errorMessage } from "../../../shared/errors.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { isRefusal, refusal, success } from "../../../shared/commandReply.js";

type DiscordInteraction = ChatInputInteraction<StringOption>;

interface PriceCheckDeps extends CommandReplies<DiscordReplyPayload>, CommandCooldown, CommandLog, GuildSettingsReader {
  findSteamGame: SteamSourceApi["findSteamGame"];
  fetchSteamPriceDetails: (appId: string | number, currency: string) => Promise<SteamPriceData | null>;
  getDealsCacheData: (currency: string) => DealInfo[] | null;
  setDealsCache: (currency: string, deals: DealInfo[]) => void;
  fetchDeals: (opts: { currency: string }) => Promise<DealInfo[]>;
  formatPrice: (value: PriceValue, currencyCode?: string | null) => string;
  DEFAULT_CURRENCY: string;
}

type PriceCheckContext = PriceCheckDeps;

function noComparableDealText(deals: readonly DealInfo[]): string | null {
  const storesNote = incompleteStoresNote(deals);
  return storesNote ? tr`Nu am gasit o oferta comparabila. ${storesNote}` : null;
}

function createPriceCheckInteractionHandler(deps: PriceCheckDeps) {
  const {
    enforceCooldown, startCommandLog, safeDefer, safeEdit, findSteamGame,
    fetchSteamPriceDetails, getGuildSettings, formatPrice, DEFAULT_CURRENCY
  } = deps;

  async function loadComparableDeals(currency: string): Promise<{ deals: DealInfo[]; failure: string | null }> {
    try {
      return { deals: await cachedDeals(deps, currency), failure: null };
    } catch (err: unknown) {
      return { deals: [], failure: errorMessage(err) };
    }
  }

  async function handlePriceCheck(interaction: DiscordInteraction, games: readonly GameConfig[] = []): Promise<unknown> {
    const query = optionsOf(interaction, "price-check").text("joc").trim();
    if (!query) throw refusal(tr`trebuie sa specifici jocul.`);
    if (!(await enforceCooldown(interaction, "price-check"))) return undefined;
    const endLog = startCommandLog(interaction, "price-check", { query });
    await safeDefer(interaction);
    const guild = interaction.guild?.id ? await getGuildSettings(interaction.guild.id) : null;
    const currency = String(guild?.currency || DEFAULT_CURRENCY);
    await safeEdit(interaction, tr`Se incarca: compar pretul pentru **${query}**...`);
    try {
      const best = await findSteamGame(games, query, currency);
      if (!best?.id) {
        endLog("not_found");
        throw refusal(tr`nu am gasit jocul \`${query}\` pe Steam.`);
      }
      const steamData = await fetchSteamPriceDetails(best.id, currency);
      if (!steamData) {
        endLog("no_details", { appId: best.id });
        throw refusal(tr`am gasit jocul pe Steam, dar pretul nu este disponibil.`);
      }
      const comparable = await loadComparableDeals(currency);
      const externalDeals = findComparableDeals(comparable.deals, query, steamData.name || best.name || query, best.id);
      endLog("ok", { appId: best.id, externalDeals: externalDeals.length, ...(comparable.failure ? { sourceFailure: comparable.failure } : {}) });
      const withoutDeals = comparable.failure ? tr`Nu am putut incarca sursele externe acum.` : noComparableDealText(comparable.deals);
      return safeEdit(interaction, {
        content: success(tr`comparatia de pret este gata.`),
        embeds: [buildPriceCheckEmbed(query, best.id, steamData, externalDeals, currency, formatPrice, withoutDeals)]
      });
    } catch (err: unknown) {
      if (!isRefusal(err)) endLog("error", { errorMsg: errorMessage(err) });
      throw commandFailure(err, tr`nu am putut face comparatia de pret acum.`);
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
