"use strict";

import { idIfKnown } from "../../../shared/knownIds.js";
import type { DealInfo } from "../../../sources/sourceTypes.js";
import { dealEndLabel, dealEndOf } from "../../../domain/deals/dealEndDate.js";
import { comparableDealPrice, dealPriceText } from "../../../domain/deals/comparablePrice.js";
import { timeNow } from "../../../shared/clock.js";
import { matchGameTitle } from "../../../shared/gameTitleMatching.js";
import {
  DEAL_COLOR,
  WARNING_COLOR,
  numericPrice,
  normalizeText,
  type DiscordEmbed,
  type FormatPrice
} from "./gameInfoEmbedPrimitives.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { numberFrom } from "../../../shared/plainValues.js";

interface EndingDealsEmbedDeps {
  enrichDealData: (deal: DealInfo, currency?: string) => Promise<DealInfo>;
  formatPrice: FormatPrice;
}

function dealDiscount(deal: DealInfo): number {
  const direct = typeof deal.discountPercent === "number" ? deal.discountPercent : numberFrom(deal.savings);
  if (Number.isFinite(direct) && direct > 0) return Math.max(0, Math.min(100, Math.round(direct)));
  const normal = numericPrice(deal.normalPrice);
  const sale = numericPrice(deal.salePrice);
  if (normal !== null && sale !== null && normal > sale) return Math.round(((normal - sale) / normal) * 100);
  return 0;
}

function dealScore(deal: DealInfo, budget: number, currency: string): number {
  const price = comparableDealPrice(deal, currency) ?? budget;
  const discount = dealDiscount(deal);
  const quality = typeof deal.qualityScore === "number" && Number.isFinite(deal.qualityScore) ? deal.qualityScore : 50;
  const reviews = typeof deal.totalReviews === "number" && Number.isFinite(deal.totalReviews) ? Math.min(25, Math.floor(deal.totalReviews / 1000)) : 0;
  const budgetFit = budget > 0 ? Math.max(0, Math.min(25, ((budget - price) / budget) * 25)) : 0;
  return discount * 1.5 + quality * 0.4 + reviews + budgetFit;
}

const MAX_LINKED_TITLE = 100;

function formatDealLine(deal: DealInfo, currency: string, formatPrice: FormatPrice): string {
  const priceText = dealPriceText(deal, currency, formatPrice);
  const discount = dealDiscount(deal);
  const store = String(deal.store || tr`magazin necunoscut`);
  const link = String(deal.link || deal.url || "");
  const title = String(deal.title || tr`Oferta fara titlu`).slice(0, MAX_LINKED_TITLE);
  const discountText = discount > 0 ? tr`, reducere ${discount}%` : "";
  return link ? `[${title}](${link}) - ${priceText}${discountText} (${store})` : `${title} - ${priceText}${discountText} (${store})`;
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
      description: tr`Nu am gasit reduceri sub bugetul cerut in sursele active.`
    };
  }
  return {
    title: `Best deals under ${formatPrice(budget, currency)}`,
    color: DEAL_COLOR,
    description: tr`Cautarea foloseste toate sursele de reduceri active, nu doar watchlist-ul serverului.`,
    fields: filtered.map((deal, index) => ({
      name: `${index + 1}. ${String(deal.title || tr`Oferta fara titlu`).slice(0, 80)}`,
      value: formatDealLine(deal, currency, formatPrice),
      inline: false
    }))
  };
}

const MAX_ENRICHED_FOR_END = 30;

async function withEndInformation(deps: EndingDealsEmbedDeps, deals: readonly DealInfo[], currency: string, now: number): Promise<DealInfo[]> {
  const known = deals.filter(deal => dealEndOf(deal, now) !== null);
  const unknown = deals.filter(deal => dealEndOf(deal, now) === null).slice(0, MAX_ENRICHED_FOR_END);
  const enriched = await Promise.all(unknown.map(deal => deps.enrichDealData(deal, currency).catch(() => deal)));
  return [...known, ...enriched];
}

export async function buildEndingDealsEmbed(deps: EndingDealsEmbedDeps, deals: DealInfo[], currency: string, limit: number, now: number = timeNow()): Promise<DiscordEmbed> {
  const ending = (await withEndInformation(deps, deals, currency, now))
    .flatMap(deal => {
      const end = dealEndOf(deal, now);
      const label = dealEndLabel(deal, now);
      return label !== null && (end === null || end.atMs >= now) ? [{ deal, end, label }] : [];
    })
    .sort((left, right) => (left.end?.atMs ?? Number.MAX_SAFE_INTEGER) - (right.end?.atMs ?? Number.MAX_SAFE_INTEGER))
    .slice(0, limit);
  if (!ending.length) {
    return {
      title: "Ending deals",
      color: WARNING_COLOR,
      description: tr`Nu am gasit oferte cu termen de expirare clar in sursele active.`
    };
  }
  return {
    title: "Ending deals",
    color: DEAL_COLOR,
    description: tr`Oferte sortate dupa termenul de expirare detectat din sursele de reduceri.`,
    fields: ending.map((item, index) => ({
      name: `${index + 1}. ${String(item.deal.title || tr`Oferta fara titlu`).slice(0, 80)}`,
      value: tr`${formatDealLine(item.deal, currency, deps.formatPrice)}\nExpira: ${item.label}`,
      inline: false
    }))
  };
}

const MAX_EXTERNAL_STORES = 6;

function storeMatchStrength(deal: DealInfo, targets: readonly string[], appId: string | undefined): "same-game" | "edition" | null {
  if (appId && idIfKnown(deal.appId || deal.steamAppID) === appId) return "same-game";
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
    const strength = storeMatchStrength(deal, targets, idIfKnown(appId));
    const bucket = strength === "same-game" ? sameGame : strength === "edition" ? editions : null;
    if (bucket && !bucket.includes(store)) bucket.push(store);
  }
  return (sameGame.length ? sameGame : editions).slice(0, MAX_EXTERNAL_STORES);
}
