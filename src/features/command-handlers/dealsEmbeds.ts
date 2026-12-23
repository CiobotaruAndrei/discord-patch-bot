"use strict";

import type { DealInfo } from "../../sources/sourceTypes.js";
import { comparableDealPrice, dealPriceText } from "../../domain/deals/comparablePrice.js";
import { matchGameTitle } from "../../shared/gameTitleMatching.js";
import {
  DEAL_COLOR,
  WARNING_COLOR,
  numericPrice,
  parseDateMs,
  normalizeText,
  type DiscordEmbed,
  type FormatPrice
} from "./gameInfoEmbedPrimitives.js";

export interface EndingDealsEmbedDeps {
  enrichDealData(deal: DealInfo, currency?: string): Promise<DealInfo>;
  formatPrice: FormatPrice;
}

export function dealDiscount(deal: DealInfo): number {
  const direct = typeof deal.discountPercent === "number" ? deal.discountPercent : Number(deal.savings);
  if (Number.isFinite(direct) && direct > 0) return Math.max(0, Math.min(100, Math.round(direct)));
  const normal = numericPrice(deal.normalPrice);
  const sale = numericPrice(deal.salePrice);
  if (normal !== null && sale !== null && normal > sale) return Math.round(((normal - sale) / normal) * 100);
  return 0;
}

export function dealScore(deal: DealInfo, budget: number, currency: string): number {
  const price = comparableDealPrice(deal, currency) ?? budget;
  const discount = dealDiscount(deal);
  const quality = typeof deal.qualityScore === "number" && Number.isFinite(deal.qualityScore) ? deal.qualityScore : 50;
  const reviews = typeof deal.totalReviews === "number" && Number.isFinite(deal.totalReviews) ? Math.min(25, Math.floor(deal.totalReviews / 1000)) : 0;
  const budgetFit = budget > 0 ? Math.max(0, Math.min(25, ((budget - price) / budget) * 25)) : 0;
  return discount * 1.5 + quality * 0.4 + reviews + budgetFit;
}

export function formatDealLine(deal: DealInfo, currency: string, formatPrice: FormatPrice): string {
  const priceText = dealPriceText(deal, currency, formatPrice);
  const discount = dealDiscount(deal);
  const store = String(deal.store || "magazin necunoscut");
  const link = String(deal.link || deal.url || "");
  const title = String(deal.title || "Oferta fara titlu");
  const discountText = discount > 0 ? `, reducere ${discount}%` : "";
  return link ? `[${title}](${link}) - ${priceText}${discountText} (${store})` : `${title} - ${priceText}${discountText} (${store})`;
}

export function endText(deal: DealInfo): string {
  if (deal.endsAt) {
    const time = parseDateMs(deal.endsAt);
    if (time !== null) return new Date(time).toISOString();
  }
  const text = String(deal.endDateStr || "").trim();
  return text && text.toLowerCase() !== "nespecificat" ? text : "termen necunoscut";
}

export function buildBestDealsEmbed(deals: DealInfo[], budget: number, currency: string, limit: number, formatPrice: FormatPrice): DiscordEmbed {
  const filtered = deals
    .filter(deal => {
      const price = comparableDealPrice(deal, currency);
      return price !== null && price <= budget;
    })
    .sort((left, right) => dealScore(right, budget, currency) - dealScore(left, budget, currency))
    .slice(0, limit);
  if (!filtered.length) {
    return {
      title: `Best deals under ${formatPrice(budget, currency)}`,
      color: WARNING_COLOR,
      description: "Nu am gasit reduceri sub bugetul cerut in sursele active."
    };
  }
  return {
    title: `Best deals under ${formatPrice(budget, currency)}`,
    color: DEAL_COLOR,
    description: "Cautarea foloseste toate sursele de reduceri active, nu doar watchlist-ul serverului.",
    fields: filtered.map((deal, index) => ({
      name: `${index + 1}. ${String(deal.title || "Oferta fara titlu").slice(0, 80)}`,
      value: formatDealLine(deal, currency, formatPrice),
      inline: false
    }))
  };
}

const DAY_MS = 86_400_000;
const MAX_ENRICHED_FOR_END = 30;

function parseEndDateMs(deal: DealInfo): number | null {
  const direct = parseDateMs(deal.endsAt);
  if (direct !== null) return direct;
  const raw = typeof deal.endDateStr === "string" ? deal.endDateStr.trim() : "";
  if (!raw || raw.toLowerCase() === "nespecificat") return null;
  const dmy = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(raw);
  if (dmy) {
    const ms = Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    return Number.isFinite(ms) ? ms + DAY_MS - 1 : null;
  }
  return parseDateMs(raw);
}

function endLabel(endMs: number | null, text: string): string {
  if (endMs === null) return text;
  const seconds = Math.floor(endMs / 1000);
  return `<t:${seconds}:f> (<t:${seconds}:R>)`;
}

async function withEndInformation(deps: EndingDealsEmbedDeps, deals: readonly DealInfo[], currency: string): Promise<DealInfo[]> {
  const known = deals.filter(deal => parseEndDateMs(deal) !== null);
  const unknown = deals.filter(deal => parseEndDateMs(deal) === null).slice(0, MAX_ENRICHED_FOR_END);
  const enriched = await Promise.all(unknown.map(deal => deps.enrichDealData(deal, currency).catch(() => deal)));
  return [...known, ...enriched];
}

export async function buildEndingDealsEmbed(deps: EndingDealsEmbedDeps, deals: DealInfo[], currency: string, limit: number, now: number = Date.now()): Promise<DiscordEmbed> {
  const ending = (await withEndInformation(deps, deals, currency))
    .map(deal => ({ deal, endMs: parseEndDateMs(deal), text: endText(deal) }))
    .filter(item => item.endMs !== null ? item.endMs >= now : item.text !== "termen necunoscut")
    .sort((left, right) => (left.endMs ?? Number.MAX_SAFE_INTEGER) - (right.endMs ?? Number.MAX_SAFE_INTEGER))
    .slice(0, limit);
  if (!ending.length) {
    return {
      title: "Ending deals",
      color: WARNING_COLOR,
      description: "Nu am gasit oferte cu termen de expirare clar in sursele active."
    };
  }
  return {
    title: "Ending deals",
    color: DEAL_COLOR,
    description: "Oferte sortate dupa termenul de expirare detectat din sursele de reduceri.",
    fields: ending.map((item, index) => ({
      name: `${index + 1}. ${String(item.deal.title || "Oferta fara titlu").slice(0, 80)}`,
      value: `${formatDealLine(item.deal, currency, deps.formatPrice)}\nExpira: ${endLabel(item.endMs, item.text)}`,
      inline: false
    }))
  };
}

const MAX_EXTERNAL_STORES = 6;

function storeMatchStrength(deal: DealInfo, targets: readonly string[], appId: string): "same-game" | "edition" | null {
  if (appId && String(deal.appId || deal.steamAppID || "") === appId) return "same-game";
  const ranks = targets.map(target => matchGameTitle(target, String(deal.title || ""))?.rank ?? 0);
  if (ranks.some(rank => rank === 3)) return "same-game";
  return ranks.some(rank => rank === 2) ? "edition" : null;
}

export function findExternalStores(deals: DealInfo[], query: string, steamName: string, appId: string | number): string[] {
  const targets = [query, steamName].filter(target => normalizeText(target));
  const sameGame: string[] = [];
  const editions: string[] = [];
  for (const deal of deals) {
    const store = String(deal.store || "").trim();
    if (!store || normalizeText(store).includes("steam")) continue;
    const strength = storeMatchStrength(deal, targets, String(appId ?? "").trim());
    const bucket = strength === "same-game" ? sameGame : strength === "edition" ? editions : null;
    if (bucket && !bucket.includes(store)) bucket.push(store);
  }
  return (sameGame.length ? sameGame : editions).slice(0, MAX_EXTERNAL_STORES);
}
