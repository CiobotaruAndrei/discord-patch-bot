
import { dealPassesFilters as nativeDealPassesFilters } from "../../native/fuzzy.js";
import { comparableDealPrice, isForeignCurrencyDeal } from "./comparablePrice.js";
import { recordOf } from "../../shared/unknownValues.js";
import { callMethod, hasMethod } from "../../shared/objectMethods.js";
import type { DealFilterFields, DealFilterRules } from "../../native/dealFilterTypes.js";

type ConvertibleDeal = DealFilterFields & { currency?: string; convertedPrice?: { amount: number; currency: string } };
type EntrySource = Map<string, unknown> | Record<string, unknown> | { toObject(): Record<string, unknown> } | null | undefined;

export function dealPassesFilters(deal: ConvertibleDeal | null | undefined, guild: (DealFilterRules & { currency?: string }) | null | undefined): boolean {
  if (!deal) return false;
  const currency = guild?.currency;
  if (!currency || !isForeignCurrencyDeal(deal, currency)) return nativeDealPassesFilters(deal, guild);
  const comparable = comparableDealPrice(deal, currency);
  if (comparable === null) return !(Number(guild.maxAbsolutePrice) > 0) && nativeDealPassesFilters(deal, guild);
  return nativeDealPassesFilters({ ...deal, salePrice: comparable }, guild);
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
