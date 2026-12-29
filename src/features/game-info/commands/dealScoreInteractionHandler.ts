"use strict";
import { embedTitle } from "./gameInfoEmbedPrimitives.js";
import type { GameConfig } from "../../../config/configTypes.js";
import { catalogFor } from "../../../config/gameCatalog.js";
import type { CommandLogEnd } from "../../command-presentation/presentationContracts.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { matchesGuildCommand } from "../../command-routing/commandMatch.js";
import { parseNumericPrice as numericPrice } from "../../../shared/priceParsing.js";

import { dealPriceText } from "../../../domain/deals/comparablePrice.js";
import { resolveCurrencyCode } from "../../../shared/domain.js";
import type {
  ChatInputInteraction,
  StringOption
} from "../../command-routing/discordInteractionPorts.js";
import type { CurrencyCode, PriceValue } from "../../../shared/currencyTypes.js";
import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import type { DealInfo } from "../../../sources/sourceTypes.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import {
  summarizeDealPriceHistory,
  type DealPriceHistorySummary,
  type DealPricePoint
} from "../dealPriceHistoryService.js";
import { closestTitleMatches } from "../../../shared/gameTitleMatching.js";

import { incompleteStoresNote } from "../../notifications/discountRebaseline.js";
import { errorDetail, errorMessage } from "../../../shared/errors.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { tr } from "../../../shared/language/botLanguage.js";

type DiscordInteraction = ChatInputInteraction<StringOption>;

interface DealScoreDeps {
  logger: LoggerFunction;
  enforceCooldown(interaction: DiscordInteraction, command: string): Promise<boolean>;
  startCommandLog(interaction: DiscordInteraction, command: string, extra?: Record<string, unknown>): CommandLogEnd;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: unknown): Promise<unknown>;
  getDealsCacheData(currency: string): DealInfo[] | null;
  setDealsCache(currency: string, deals: DealInfo[]): void;
  fetchDeals(opts: { currency: string }): Promise<DealInfo[]>;
  recordDealPriceSnapshots?(deals: readonly DealInfo[], fallbackCurrency: string, at?: Date): Promise<number>;
  readDealPriceHistory?(deal: DealInfo, fallbackCurrency: string, since: Date): Promise<DealPricePoint[]>;
  getGuildSettings(guildId: string): Promise<GuildSettings | null>;
  formatPrice(value: PriceValue, currencyCode?: string | null): string;
  DEFAULT_CURRENCY: string;
  MessageFlags: { Ephemeral: number };
}

type DealScoreContext = DealScoreDeps;

const MAX_SCORED_CANDIDATES = 10;
const POPULAR_REVIEW_COUNT = 25_000;
const PRICE_TIER_SCALE: Readonly<Record<CurrencyCode, number>> = { USD: 1, EUR: 1, GBP: 0.8, RON: 5 };

function pricePoints(sale: number, currency: CurrencyCode): number {
  const scale = PRICE_TIER_SCALE[currency];
  if (sale <= 5 * scale) return 2;
  if (sale <= 15 * scale) return 1.4;
  if (sale <= 30 * scale) return 0.8;
  return 0.3;
}

function discountPercent(deal: DealInfo): number {
  if (typeof deal.discountPercent === "number" && Number.isFinite(deal.discountPercent)) return Math.max(0, Math.min(100, deal.discountPercent));
  const savings = numericPrice(deal.savings);
  if (savings !== null) return Math.max(0, Math.min(100, savings));
  const normal = numericPrice(deal.normalPrice);
  const sale = numericPrice(deal.salePrice);
  if (normal && sale !== null && normal > 0 && sale <= normal) return Math.round(((normal - sale) / normal) * 100);
  return 0;
}

export function closestDealCandidates(deals: readonly DealInfo[], query: string): DealInfo[] {
  return closestTitleMatches(deals, query, deal => String(deal.title || "")).slice(0, MAX_SCORED_CANDIDATES);
}

export function scoreDeal(deal: DealInfo, requestedCurrency: string, history: DealPriceHistorySummary = summarizeDealPriceHistory([])): { score: number; reasons: string[]; confidence: "low" | "medium" | "high" } {
  const currency = resolveCurrencyCode(deal.currency || requestedCurrency);
  const discount = discountPercent(deal);
  const sale = numericPrice(deal.salePrice);
  const normal = numericPrice(deal.normalPrice);
  const quality = typeof deal.qualityScore === "number" && Number.isFinite(deal.qualityScore) ? Math.max(0, Math.min(100, deal.qualityScore)) : 0;
  const reviews = typeof deal.totalReviews === "number" && Number.isFinite(deal.totalReviews) ? Math.max(0, deal.totalReviews) : 0;
  let points = 0;
  points += Math.min(4, discount / 20);
  if (sale !== null) points += pricePoints(sale, currency);
  if (normal !== null && sale !== null && normal > sale) points += Math.min(1, (normal - sale) / Math.max(normal, 1));
  points += quality > 0 ? quality / 100 : 0.5;
  points += Math.min(1, reviews / POPULAR_REVIEW_COUNT) / 2;
  points += String(deal.store || "").toLowerCase().includes("steam") ? 0.4 : 0.2;
  if (history.confidence !== "low" && sale !== null && history.historicalMin !== null && history.recentMedian !== null) {
    const minimumRatio = history.historicalMin > 0 ? sale / history.historicalMin : 1;
    if (minimumRatio <= 1.02) points += 1.5;
    else if (minimumRatio <= 1.1) points += 1;
    else if (sale <= history.recentMedian) points += 0.6;
    else points -= Math.min(0.8, (sale - history.recentMedian) / Math.max(history.recentMedian, 1));
  }
  const score = Math.max(1, Math.min(10, Math.round(points * 10) / 10));
  const reasons = [
    tr`reducere ${discount}%`,
    sale !== null ? tr`pret curent ${sale} ${currency}` : tr`pret curent necunoscut`,
    quality > 0 ? tr`calitate ${Math.round(quality)}%` : tr`calitate indisponibila`,
    reviews > 0 ? tr`popularitate ${reviews} recenzii` : tr`popularitate indisponibila`,
    history.confidence === "low"
      ? tr`istoric insuficient (${history.sampleCount}/3 zile cu preturi); incredere redusa`
      : tr`minim istoric ${history.historicalMin} ${currency}; mediana recenta ${history.recentMedian} ${currency}; incredere ${history.confidence}`
  ];
  return { score, reasons, confidence: history.confidence };
}

type DealHistoryPort = Pick<DealScoreDeps, "logger" | "recordDealPriceSnapshots" | "readDealPriceHistory">;

export async function selectBestDeal(
  port: DealHistoryPort,
  deals: readonly DealInfo[],
  query: string,
  currency: string
): Promise<{ deal: DealInfo; scored: ReturnType<typeof scoreDeal> } | null> {
  const matches = closestDealCandidates(deals, query);
  if (!matches.length) return null;
  if (port.recordDealPriceSnapshots) {
    await port.recordDealPriceSnapshots(matches, currency).catch(error => {
      port.logger("WARN", "DEAL_PRICE_HISTORY", "Snapshot-urile curente nu au putut fi salvate", error);
    });
  }
  const candidates = await Promise.all(matches.map(async deal => {
    let history = summarizeDealPriceHistory([]);
    if (port.readDealPriceHistory) {
      try {
        const points = await port.readDealPriceHistory(deal, currency, new Date(Date.now() - 365 * 86_400_000));
        history = summarizeDealPriceHistory(points);
      } catch (error) {
        port.logger("WARN", "DEAL_PRICE_HISTORY", "Istoricul pretului nu a putut fi citit", error);
      }
    }
    return { deal, scored: scoreDeal(deal, currency, history) };
  }));
  return candidates.sort((left, right) => right.scored.score - left.scored.score)[0];
}

function createDealScoreInteractionHandler(deps: DealScoreDeps) {
  const {
    enforceCooldown, startCommandLog, safeDefer, safeEdit, getDealsCacheData,
    setDealsCache, fetchDeals, getGuildSettings, formatPrice, DEFAULT_CURRENCY
  } = deps;

  async function loadDeals(currency: string): Promise<{ deals: DealInfo[]; error: string | null }> {
    const cached = getDealsCacheData(currency);
    if (cached) return { deals: cached, error: null };
    try {
      const deals = await fetchDeals({ currency });
      setDealsCache(currency, deals);
      return { deals, error: null };
    } catch (err: unknown) {
      return { deals: [], error: errorMessage(err) };
    }
  }

  async function handleDealScore(interaction: DiscordInteraction, games: readonly GameConfig[] = []): Promise<unknown> {
    const query = String(interaction.options.getString("game", true) || "").trim();
    if (!query) return interaction.reply?.({ content: tr`Eroare: trebuie sa specifici jocul.`, flags: deps.MessageFlags.Ephemeral });
    if (!(await enforceCooldown(interaction, "deal-score"))) return undefined;
    const endLog = startCommandLog(interaction, "deal-score", { query });
    await safeDefer(interaction);
    const guild = interaction.guild?.id ? await getGuildSettings(interaction.guild.id) : null;
    const currency = String(guild?.currency || DEFAULT_CURRENCY);
    const loaded = await loadDeals(currency);
    if (loaded.error) {
      endLog("source_error", { errorMsg: loaded.error });
      await safeEdit(interaction, tr`Eroare: nu am putut incarca ofertele pentru scor acum: ${loaded.error}`);
      return handledCommandError(loaded.error);
    }
    const best = await selectBestDeal(deps, loaded.deals, catalogFor(games).byKeyOrAlias(query)?.name ?? query, currency);
    if (!best) {
      endLog("not_found");
      const storesNote = incompleteStoresNote(loaded.deals);
      return safeEdit(interaction, tr`Nu am gasit o oferta activa comparabila pentru \`${query}\`.${storesNote ? `\n${storesNote}` : ""}`);
    }
    const { deal, scored } = best;
    const price = dealPriceText(deal, currency, formatPrice);
    endLog("ok", { score: scored.score, historyConfidence: scored.confidence });
    return safeEdit(interaction, {
      embeds: [{
        title: embedTitle("Deal score", deal.title || query),
        url: String(deal.link || deal.url || "") || undefined,
        color: scored.score >= 8 ? 0x2ecc71 : scored.score >= 6 ? 0xf1c40f : 0xe67e22,
        description: tr`Scor: **${scored.score}/10**\nPret: **${price}**\nMagazin: **${deal.store || tr`necunoscut`}**`,
        fields: [{ name: tr`Motive`, value: scored.reasons.join("\n"), inline: false }]
      }]
    });
  }

  return { handleDealScore };
}

function isDealScoreCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "deal-score");
}

function buildDealScoreCommandHandler(target: DealScoreContext) {
  const handlers = createDealScoreInteractionHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isDealScoreCommand(interaction),
    handle: async (interaction, games) => {
      try {
        return await handlers.handleDealScore(interaction, games);
      } catch (err: unknown) {
        target.logger("ERROR", "DEAL_SCORE", "Eroare in /deal-score", errorDetail(err));
        const payload = { content: tr`Eroare: nu am putut calcula scorul ofertei.`, flags: target.MessageFlags.Ephemeral };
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
  createDealScoreInteractionHandler,
  scoreDeal,
  buildCommandHandler: buildDealScoreCommandHandler
};

export const DEAL_SCORE_HANDLER_KEYS = [
  "DEFAULT_CURRENCY",
  "MessageFlags",
  "enforceCooldown",
  "fetchDeals",
  "formatPrice",
  "getDealsCacheData",
  "getGuildSettings",
  "logger",
  "readDealPriceHistory",
  "recordDealPriceSnapshots",
  "safeDefer",
  "safeEdit",
  "setDealsCache",
  "startCommandLog"
] as const;

export type DealScoreKeysProof = Proven<ExactKeys<Parameters<typeof buildDealScoreCommandHandler>[0], typeof DEAL_SCORE_HANDLER_KEYS>>;
