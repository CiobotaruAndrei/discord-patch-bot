"use strict";
import { parseNumericPrice as numericPrice } from "../../shared/priceParsing.js";

import type { PriceValue } from "../../types.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import { matchDealTitle } from "../game-info/dealTitleMatching.js";

export interface SteamPriceData {
  name?: string;
  is_free?: boolean;
  price_overview?: { initial: number; final: number; discount_percent: number } | null;
}

type FormatPrice = (value: PriceValue, currencyCode?: string | null) => string;

function normalizeTitle(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}


function steamPriceLine(data: SteamPriceData, currency: string, formatPrice: FormatPrice): string {
  if (data.is_free) return "Steam [verde]: GRATUIT";
  const overview = data.price_overview;
  if (!overview) return "Steam [verde]: pret indisponibil";
  const current = overview.final / 100;
  const old = overview.initial / 100;
  const discount = overview.discount_percent;
  if (discount > 0 && old > current) {
    return `Steam [verde]: ${formatPrice(current, currency)} (reducere ${discount}%, pret vechi ${formatPrice(old, currency)})`;
  }
  return `Steam [verde]: ${formatPrice(current, currency)}`;
}

function titleTokens(value: string): string[] {
  return normalizeTitle(value).split(" ").filter(token => token.length >= 2);
}

export function titlesComparable(target: string, title: string): boolean {
  const normalizedTarget = normalizeTitle(target);
  const normalizedTitle = normalizeTitle(title);
  if (!normalizedTarget || !normalizedTitle) return false;
  if (normalizedTarget === normalizedTitle) return true;
  const targetTokens = new Set(titleTokens(target));
  const dealTokens = new Set(titleTokens(title));
  if (targetTokens.size === 0 || dealTokens.size === 0) return false;
  let shared = 0;
  for (const token of targetTokens) if (dealTokens.has(token)) shared++;
  const coverage = shared / targetTokens.size;
  const union = targetTokens.size + dealTokens.size - shared;
  const jaccard = union > 0 ? shared / union : 0;
  return coverage === 1 || jaccard >= 0.6;
}

const SAME_APP_RANK = 4;
const EXACT_TITLE_RANK = 3;
const MAX_COMPARABLE_DEALS = 5;

function comparableRank(deal: DealInfo, targets: readonly string[], appId: string): { rank: number; extraTokens: number } | null {
  if (appId && String(deal.appId ?? "").trim() === appId) return { rank: SAME_APP_RANK, extraTokens: 0 };
  const title = String(deal.title || "");
  if (!normalizeTitle(title) || !targets.some(target => titlesComparable(target, title))) return null;
  let best = { rank: 0, extraTokens: Number.MAX_SAFE_INTEGER };
  for (const target of targets) {
    const match = matchDealTitle(target, title);
    if (match && (match.rank > best.rank || (match.rank === best.rank && match.extraTokens < best.extraTokens))) best = match;
  }
  return best;
}

export function findComparableDeals(deals: DealInfo[], query: string, steamName: string, appId: string | number): DealInfo[] {
  const appIdStr = String(appId ?? "").trim();
  const targets = [query, steamName].map(value => String(value || "")).filter(Boolean);
  const ranked = deals.flatMap(deal => {
    if (normalizeTitle(String(deal.store || "")).includes("steam")) return [];
    const rank = comparableRank(deal, targets, appIdStr);
    return rank ? [{ deal, ...rank }] : [];
  });
  const sameGame = ranked.filter(item => item.rank >= EXACT_TITLE_RANK);
  return (sameGame.length ? sameGame : ranked)
    .sort((left, right) => right.rank - left.rank || left.extraTokens - right.extraTokens)
    .slice(0, MAX_COMPARABLE_DEALS)
    .map(item => item.deal);
}

export function buildPriceCheckEmbed(
  query: string,
  appId: string | number,
  steamData: SteamPriceData,
  externalDeals: DealInfo[],
  currency: string,
  formatPrice: FormatPrice,
  externalError: string | null
): Record<string, unknown> {
  const fields: Array<{ name: string; value: string; inline: boolean }> = [
    {
      name: "Steam",
      value: steamPriceLine(steamData, currency, formatPrice),
      inline: false
    }
  ];
  if (externalDeals.length) {
    for (const deal of externalDeals) {
      const price = numericPrice(deal.salePrice);
      const priceText = price === null ? String(deal.salePrice ?? "pret indisponibil") : formatPrice(price, String(deal.currency || currency));
      const store = String(deal.store || "magazin extern");
      const link = String(deal.link || deal.url || "");
      fields.push({
        name: store,
        value: link ? `${priceText} - ${link}` : priceText,
        inline: false
      });
    }
  } else {
    fields.push({
      name: "Alte surse",
      value: externalError || "Nu am gasit o oferta comparabila in sursele de reduceri active ale botului.",
      inline: false
    });
  }
  return {
    title: `Price check: ${steamData.name || query}`,
    url: `https://store.steampowered.com/app/${appId}`,
    color: 0x2ecc71,
    description: "Pretul Steam este afisat pe embed-ul verde; celelalte randuri sunt comparatii din sursele externe deja folosite de bot.",
    fields
  };
}
