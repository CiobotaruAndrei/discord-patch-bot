import { dateNow } from "../../shared/clock.js";
import { dateOrNull, isRecord, listOf, recordsIn, textOf } from "../../shared/unknownValues.js";
import type { PendingDiscount, PendingUpdate } from "../guild-config/notificationSettingsTypes.js";

function coerceValidDate(raw: unknown): Date {
  return (raw === "" ? null : dateOrNull(raw)) ?? dateNow();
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
