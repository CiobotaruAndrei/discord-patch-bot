import { idIfKnown } from "../../shared/knownIds.js";
import { comparableDealPrice } from "../../domain/deals/comparablePrice.js";
import type { DealInfo } from "../../sources/sourceTypes.js";
import { memberOf } from "../../shared/unknownValues.js";
import { BOT_LANGUAGES, currentLanguage, tr, type BotLanguage } from "../../shared/language/botLanguage.js";
import { isMatchableTitle } from "../../domain/deals/priceAlertMatching.js";
import { watchedGameOf, type WatchedGame } from "./personalPriceAlertRepository.js";
import { numberFrom } from "../../shared/plainValues.js";

const MAX_CUSTOM_ID_LENGTH = 100;
const MAX_LINK_LENGTH = 512;
const PRICE_WATCH = /^price-watch:([a-z]{2}):([A-Z]{3}):(\d+(?:\.\d{1,2})?):(\d*):(.+)$/s;

type DealButton =
  | { type: 2; style: 2; label: string; custom_id: string }
  | { type: 2; style: 5; label: string; url: string };

export interface DealActionRow {
  type: 1;
  components: DealButton[];
}

export interface PriceWatchRequest {
  game: WatchedGame;
  price: number;
  currency: string;
  language: BotLanguage;
}

function priceWatchId(deal: DealInfo, currency: string): string | null {
  const price = comparableDealPrice(deal, currency);
  const { name, appId } = watchedGameOf(deal);
  if (price === null || price <= 0 || !name) return null;
  const prefix = `price-watch:${currentLanguage()}:${currency}:${price.toFixed(2)}:${appId ?? ""}:`;
  const room = MAX_CUSTOM_ID_LENGTH - prefix.length;
  if (!appId && (name.length > room || !isMatchableTitle(name))) return null;
  return `${prefix}${name.slice(0, room)}`;
}

export function readPriceWatch(customId: string): PriceWatchRequest | null {
  const [, languageCode, currency, price, appId, name] = PRICE_WATCH.exec(customId) ?? [];
  const language = memberOf(BOT_LANGUAGES, languageCode);
  if (!language || currency === undefined || appId === undefined || name === undefined) return null;
  return { language, currency, price: numberFrom(price), game: { name, appId: idIfKnown(appId) } };
}

export function dealActionRow(deal: DealInfo, currency: string): DealActionRow | null {
  const watchId = priceWatchId(deal, currency);
  const link = String(deal.link || deal.url || "");
  const buttons: DealButton[] = [
    ...(watchId ? [{ type: 2 as const, style: 2 as const, label: tr`Anunta-ma la pret mai mic`, custom_id: watchId }] : []),
    ...(/^https:\/\//.test(link) && link.length <= MAX_LINK_LENGTH
      ? [{ type: 2 as const, style: 5 as const, label: tr`Vezi pe ${deal.store || tr`magazin`}`, url: link }]
      : [])
  ];
  return buttons.length ? { type: 1, components: buttons } : null;
}

export function dealActionRows(deals: readonly DealInfo[], currency: string): DealActionRow[] {
  const offered = new Set<string>();
  return deals.flatMap((deal): DealActionRow[] => {
    const id = priceWatchId(deal, currency) ?? idIfKnown(deal.id ?? deal.link);
    if (id !== undefined && offered.has(id)) return [];
    if (id !== undefined) offered.add(id);
    const row = dealActionRow(deal, currency);
    return row ? [row] : [];
  });
}
