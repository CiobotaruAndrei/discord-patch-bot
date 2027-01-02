import crypto from "crypto";
import type { DealInfo } from "../sources/sourceTypes.js";
import { numberFrom, textFrom } from "../shared/plainValues.js";

export const HASH_VERSION = 2;

export function normalizeTitleForDedupeFallback(value: unknown): string {
  return textFrom(value)
    .toLowerCase()
    .replace(/[®©™]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function scoreListingCandidateFallback(href: unknown, text: unknown, keywords: unknown): number {
  if (!Array.isArray(keywords) || keywords.length === 0) return 0;
  const haystack = `${textFrom(href)} ${textFrom(text)}`.toLowerCase();
  let score = 0;
  for (const k of keywords) {
    const kw = textFrom(k).toWellFormed().toLowerCase();
    if (kw && haystack.includes(kw)) score++;
  }
  return score;
}

function extractDateScoreFallback(url: unknown): number {
  const u = textFrom(url).toLowerCase();
  const dateAt = /(\d{4})[-/](\d{2})[-/](\d{2})/y;
  for (let start = 0; start + 10 <= u.length; start++) {
    dateAt.lastIndex = start;
    const m = dateAt.exec(u);
    if (!m) continue;
    const year = numberFrom(m[1]);
    const month = numberFrom(m[2]);
    const day = numberFrom(m[3]);
    if (!(year >= 2000 && year <= 2100 && month >= 1 && month <= 12 && day >= 1 && day <= 31)) continue;
    const t = Date.UTC(year, month - 1, day);
    if (Number.isNaN(t)) continue;
    const d = new Date(t);
    if (d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day) return t;
  }
  return 0;
}

const TAG_ENTITY_OR_SPACE = /<[a-z/!?][^>]*>|&(nbsp|amp|quot|#39|apos|lt|gt);|\s+/gi;
const ENTITY_OR_SPACE = /&(nbsp|amp|quot|#39|apos|lt|gt);|\s+/gi;
const CLEAN_TEXT_ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", quot: '"', "#39": "'", apos: "'", lt: "<", gt: ">"
};

export function cleanTextFallback(value: unknown): string {
  const text = textFrom(value).toWellFormed();
  const written = (match: string, entity: string | undefined): string => entity ? CLEAN_TEXT_ENTITIES[entity.toLowerCase()] ?? match : " ";
  const tagsEnd = text.lastIndexOf(">") + 1;
  const cleaned = text.slice(0, tagsEnd).replace(TAG_ENTITY_OR_SPACE, written) + text.slice(tagsEnd).replace(ENTITY_OR_SPACE, written);
  return cleaned.replace(/\s+/g, " ").trim();
}

export function stableUpdateIdFallback(title: unknown, link: unknown): string {
  const base = `${textFrom(title)}|${textFrom(link)}`;
  return crypto.createHash("sha256").update(base).digest("hex").substring(0, 16);
}

function normalizeDealStateFallback(deal: DealInfo): string {
  return [
    deal.salePrice ?? "",
    deal.normalPrice ?? "",
    deal.savings ?? ""
  ].map(value => String(value).trim().toLowerCase()).join(":");
}

export function dealHashFallback(deal: DealInfo): string {
  let stableKey;
  if (deal.store === "Steam" && deal.steamAppID) {
    stableKey = `steam:${deal.steamAppID}:${normalizeDealStateFallback(deal)}`;
  } else if (deal.store === "Epic Games" && deal.id) {
    const rawId = String(deal.id).replace(/^epic_/, "");
    stableKey = `epic:${rawId}:${normalizeDealStateFallback(deal)}`;
  } else {
    stableKey = `${deal.store ?? ""}:${normalizeTitleForDedupeFallback(deal.title)}:${normalizeDealStateFallback(deal)}`;
  }
  return crypto.createHash("sha256").update(stableKey).digest("hex");
}

export interface ListingAnchorInput {
  href: string;
  rawText: string;
}

export interface RankedListingResult {
  href: string;
  text: string;
}

export function extractAndRankListingCandidatesFallback(
  anchors: readonly ListingAnchorInput[],
  keywords: readonly string[],
  maxResults: number
): RankedListingResult[] {
  const hasKeywords = Array.isArray(keywords) && keywords.length > 0;
  const seen = new Set<string>();
  const scored: Array<{ href: string; text: string; score: number; date: number; position: number }> = [];
  let position = 0;
  for (const anchor of anchors) {
    const href = String(anchor?.href || "").toWellFormed();
    if (!href) continue;
    const text = cleanTextFallback(anchor?.rawText);
    const score = hasKeywords ? scoreListingCandidateFallback(href, text, keywords) : 0;
    if (hasKeywords && score === 0) continue;
    const current = position++;
    if (seen.has(href)) continue;
    seen.add(href);
    scored.push({ href, text, score, date: extractDateScoreFallback(href), position: current });
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.date !== a.date) return b.date - a.date;
    return a.position - b.position;
  });
  const limit = maxResults > 0 ? maxResults : scored.length;
  return scored.slice(0, limit).map(entry => ({ href: entry.href, text: entry.text }));
}
