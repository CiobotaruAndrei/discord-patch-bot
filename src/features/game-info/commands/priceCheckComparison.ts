"use strict";
import { idIfKnown } from "../../../shared/knownIds.js";
import { embedTitle } from "./gameInfoEmbedPrimitives.js";
import { dealPriceText } from "../../../domain/deals/comparablePrice.js";

import type { PriceValue } from "../../../shared/currencyTypes.js";
import type { DealInfo } from "../../../sources/sourceTypes.js";
import { compareTitleMatches, matchGameTitle, normalizeGameTitle } from "../../../shared/gameTitleMatching.js";
import type { TitleMatch } from "../../../shared/gameTitleMatching.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { steamStoreUrl } from "../../../sources/steam/steamStoreLinks.js";

export interface SteamPriceData {
  name?: string | undefined;
  is_free?: boolean | undefined;
  price_overview?: { initial: number; final: number; discount_percent: number; currency?: string | undefined } | null | undefined;
}

type FormatPrice = (value: PriceValue, currencyCode?: string | null) => string;

function steamPriceLine(data: SteamPriceData, requestedCurrency: string, formatPrice: FormatPrice): string {
  if (data.is_free) return tr`Steam [verde]: GRATUIT`;
  const overview = data.price_overview;
  if (!overview) return tr`Steam [verde]: pret indisponibil`;
  const currency = overview.currency || requestedCurrency;
  const current = overview.final / 100;
  const old = overview.initial / 100;
  const discount = overview.discount_percent;
  if (discount > 0 && old > current) {
    return tr`Steam [verde]: ${formatPrice(current, currency)} (reducere ${discount}%, pret vechi ${formatPrice(old, currency)})`;
  }
  return tr`Steam [verde]: ${formatPrice(current, currency)}`;
}

const SAME_APP_RANK = 4;
const EXACT_TITLE_RANK = 3;
const MAX_COMPARABLE_DEALS = 5;

function comparableRank(deal: DealInfo, targets: readonly string[], appId: string | undefined): { rank: number; extraTokens: number } | null {
  if (appId && idIfKnown(deal.appId) === appId) return { rank: SAME_APP_RANK, extraTokens: 0 };
  let best: TitleMatch | null = null;
  for (const target of targets) {
    const match = matchGameTitle(target, String(deal.title || ""));
    if (match && (!best || compareTitleMatches(match, best) < 0)) best = match;
  }
  return best;
}

export function findComparableDeals(deals: DealInfo[], query: string, steamName: string, appId: string | number | undefined): DealInfo[] {
  const appIdStr = idIfKnown(appId);
  const targets = [query, steamName].map(value => String(value || "")).filter(Boolean);
  const ranked = deals.flatMap(deal => {
    if (normalizeGameTitle(String(deal.store || "")).includes("steam")) return [];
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
      const priceText = dealPriceText(deal, currency, formatPrice);
      const store = String(deal.store || tr`magazin extern`);
      const link = String(deal.link || deal.url || "");
      fields.push({
        name: store,
        value: link ? `${priceText} - ${link}` : priceText,
        inline: false
      });
    }
  } else {
    fields.push({
      name: tr`Alte surse`,
      value: externalError || tr`Nu am gasit o oferta comparabila in sursele de reduceri active ale botului.`,
      inline: false
    });
  }
  return {
    title: embedTitle("Price check", steamData.name || query),
    url: steamStoreUrl(appId),
    color: 0x2ecc71,
    description: tr`Pretul Steam este afisat pe embed-ul verde; celelalte randuri sunt comparatii din sursele externe deja folosite de bot.`,
    fields
  };
}
