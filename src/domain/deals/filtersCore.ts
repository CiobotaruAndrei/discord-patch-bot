
import { comparableDealPrice, isForeignCurrencyDeal } from "./comparablePrice.js";
import { recordOf } from "../../shared/unknownValues.js";
import { callMethod, hasMethod } from "../../shared/objectMethods.js";
import type { DealFilterFields, DealFilterRules } from "./dealFilterTypes.js";
import { numberFrom, textFrom } from "../../shared/plainValues.js";

type ConvertibleDeal = DealFilterFields & { currency?: string; convertedPrice?: { amount: number; currency: string } };
type EntrySource = Map<string, unknown> | Record<string, unknown> | { toObject: () => Record<string, unknown> } | null | undefined;

function passesFilterRules(deal: DealFilterFields, guild: DealFilterRules | null | undefined): boolean {
  const minDisc = guild?.minDiscountPercent ?? 0;
  const incFree = guild?.includeFreeGames !== false;
  const incPaid = guild?.includePaidDiscounts !== false;
  const maxPrice = numberFrom(guild?.maxAbsolutePrice) || 0;
  const enabledStores = Array.isArray(guild?.enabledStores) ? guild.enabledStores : [];

  const salePriceNum = parseFloat(textFrom(deal.salePrice));
  const isFree = salePriceNum === 0;
  const savingsNum = numberFrom(deal.savings);

  if (isFree && !incFree) return false;
  if (!isFree && !incPaid) return false;
  if (!isFree && (!Number.isFinite(savingsNum) || savingsNum < minDisc)) return false;
  if (!isFree && maxPrice > 0 && Number.isFinite(salePriceNum) && salePriceNum > maxPrice) return false;
  if (enabledStores.length > 0 && !enabledStores.includes(textFrom(deal.store))) return false;
  return true;
}

export function dealPassesFilters(deal: ConvertibleDeal | null | undefined, guild: (DealFilterRules & { currency?: string }) | null | undefined): boolean {
  if (!deal) return false;
  const currency = guild?.currency;
  if (!currency || !isForeignCurrencyDeal(deal, currency)) return passesFilterRules(deal, guild);
  const comparable = comparableDealPrice(deal, currency);
  if (comparable === null) return !(numberFrom(guild.maxAbsolutePrice) > 0) && passesFilterRules(deal, guild);
  return passesFilterRules({ ...deal, salePrice: comparable }, guild);
}

export function toEntries(value: EntrySource): Array<[string, unknown]> {
  if (!value) return [];
  if (value instanceof Map) return Array.from(value.entries());
  if (hasMethod(value, "toObject")) return Object.entries(recordOf(callMethod(value, "toObject")));
  return Object.entries(value);
}

export function mapToObject<T>(map: Map<string, T>): Record<string, T> {
  return Object.fromEntries(Array.from(map.entries()));
}

export function rotateAfter<T>(keys: T[], lastKey: T | null | undefined): T[] {
  if (!lastKey || !keys.includes(lastKey)) return keys;
  const index = keys.indexOf(lastKey);
  return keys.slice(index + 1).concat(keys.slice(0, index + 1));
}
