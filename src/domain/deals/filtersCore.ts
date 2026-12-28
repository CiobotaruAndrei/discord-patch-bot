
import { dealPassesFilters as nativeDealPassesFilters } from "../../native/fuzzy.js";
import { comparableDealPrice, isForeignCurrencyDeal } from "./comparablePrice.js";
import { dateOrNull, isRecord, listOf, recordOf, recordsIn, textOf } from "../../shared/unknownValues.js";
import { callMethod, hasMethod } from "../../shared/objectMethods.js";
import type { DealInfo, GuildSettings, PendingDiscount, PendingUpdate } from "../../types.js";

type EntrySource = Map<string, unknown> | Record<string, unknown> | { toObject(): Record<string, unknown> } | null | undefined;

export function dealPassesFilters(deal: DealInfo | null | undefined, guild: GuildSettings | null | undefined): boolean {
  if (!deal) return false;
  const currency = guild?.currency;
  if (!currency || !isForeignCurrencyDeal(deal, currency)) return nativeDealPassesFilters(deal, guild);
  const comparable = comparableDealPrice(deal, currency);
  if (comparable === null) return !(Number(guild.maxAbsolutePrice) > 0) && nativeDealPassesFilters(deal, guild);
  return nativeDealPassesFilters({ ...deal, salePrice: comparable }, guild);
}

function coerceValidDate(raw: unknown): Date {
  return (raw === "" ? null : dateOrNull(raw)) ?? new Date();
}

function countOf(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

function pendingAliasIds(value: unknown): { aliasIds?: string[] } {
  const aliasIds = listOf(value).flatMap(entry => typeof entry === "string" && entry ? [entry] : []);
  return aliasIds.length ? { aliasIds } : {};
}

export function normalizePendingUpdateArray(arr: unknown): PendingUpdate[] {
  return recordsIn(arr).filter(candidate => Boolean(candidate.id)).map(candidate => ({
    id: String(candidate.id),
    title: String(candidate.title || ""),
    link: String(candidate.link || ""),
    excerpt: String(candidate.excerpt || ""),
    thumbnail: textOf(candidate.thumbnail) || null,
    image: textOf(candidate.image) || null,
    timestamp: candidate.timestamp instanceof Date ? candidate.timestamp : textOf(candidate.timestamp),
    createdAt: coerceValidDate(candidate.createdAt),
    attempts: countOf(candidate.attempts),
    ...(candidate.heldForDigestAt instanceof Date ? { heldForDigestAt: candidate.heldForDigestAt } : {}),
    ...pendingAliasIds(candidate.aliasIds)
  }));
}

export function normalizePendingDiscountArray(arr: unknown): PendingDiscount[] {
  return recordsIn(arr).filter(candidate => Boolean(candidate.hash)).map(candidate => ({
    hash: String(candidate.hash),
    snapshot: isRecord(candidate.snapshot) ? candidate.snapshot : null,
    lastSeenAt: coerceValidDate(candidate.lastSeenAt),
    attempts: countOf(candidate.attempts)
  }));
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
