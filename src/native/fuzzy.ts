import type { GameConfig } from "../config/configTypes.js";
import type { DealFilterFields, DealFilterRules } from "./dealFilterTypes.js";
import type { DealInfo } from "../sources/sourceTypes.js";
import type { NativeFuzzyModule } from "./fuzzyNativeBridge.js";
import {
  ensureNativeFuzzy,
  getNativeFuzzy,
  isRustFuzzyAvailable,
  loadNativeFuzzy,
  missingCriticalNativeExports,
  nativeFallbackAllowed
} from "./fuzzyNativeBridge.js";
import { NATIVE_FALLBACK_FUNCTIONS, getNativeFallbackTotals, recordNativeFallback } from "./fuzzyFallbackMetrics.js";
import {
  HASH_VERSION,
  cleanTextFallback,
  dealHashFallback,
  dealPassesFiltersFallback,
  extractAndRankListingCandidatesFallback,
  extractDateScoreFallback,
  findGameKeysFallback,
  isGoodSteamArticleUrlFallback,
  levenshteinFallback,
  normalizeTitleForDedupeFallback,
  chooseBestSteamMatchIndexFallback,
  dedupeAndRankDealsIndexFallback,
  rankListingCandidatesFallback,
  stableUpdateIdFallback,
  type DealCandidateInput,
  type FuzzyMatchKeys,
  type ListingAnchorInput,
  type RankedListingResult,
  type SteamMatchItemInput
} from "./fuzzyFallbacks.js";

function callNativeText<Args extends string[]>(
  pick: (module: NativeFuzzyModule) => ((...args: Args) => string) | undefined,
  ...args: Args
): string | null {
  const native = loadNativeFuzzy();
  const fn = native ? pick(native) : undefined;
  return fn ? fn.apply(native, args) : null;
}

export {
  HASH_VERSION,
  NATIVE_FALLBACK_FUNCTIONS,
  dealHashFallback,
  dealPassesFiltersFallback,
  ensureNativeFuzzy,
  extractAndRankListingCandidatesFallback,
  findGameKeysFallback,
  getNativeFallbackTotals,
  getNativeFuzzy,
  isRustFuzzyAvailable,
  levenshteinFallback,
  missingCriticalNativeExports,
  nativeFallbackAllowed,
  rankListingCandidatesFallback,
  recordNativeFallback,
  chooseBestSteamMatchIndexFallback,
  dedupeAndRankDealsIndexFallback,
  stableUpdateIdFallback
};
export type { ListingAnchorInput };

export function levenshtein(a: string, b: string): number {
  const native = loadNativeFuzzy();
  if (native) return native.levenshtein(a, b);
  return levenshteinFallback(a, b);
}

export function normalizeTitleForDedupe(value: unknown): string {
  return callNativeText(native => native.normalizeTitleForDedupe ?? native.normalize_title_for_dedupe, String(value || "")) ?? normalizeTitleForDedupeFallback(value);
}

export function cleanText(value: unknown): string {
  return callNativeText(native => native.cleanText ?? native.clean_text, String(value || "")) ?? cleanTextFallback(value);
}
export function isGoodSteamArticleUrl(url: unknown): boolean {
  const native = loadNativeFuzzy();
  if (native) {
    const fn = typeof native.isGoodSteamArticleUrl === "function" ? native.isGoodSteamArticleUrl : native.is_good_steam_article_url;
    if (typeof fn === "function") {
      try { return fn.call(native, String(url || "")); }
      catch (err) { recordNativeFallback("isGoodSteamArticleUrl", err); }
    }
  }
  return isGoodSteamArticleUrlFallback(url);
}

export function extractDateScore(url: unknown): number {
  const native = loadNativeFuzzy();
  if (native) {
    const fn = typeof native.extractDateScore === "function" ? native.extractDateScore : native.extract_date_score;
    if (typeof fn === "function") {
      try { return fn.call(native, String(url || "")); }
      catch (err) { recordNativeFallback("extractDateScore", err); }
    }
  }
  return extractDateScoreFallback(url);
}
export function extractAndRankListingCandidates(
  anchors: ListingAnchorInput[],
  keywords: readonly string[],
  maxResults: number
): RankedListingResult[] {
  if (!Array.isArray(anchors) || anchors.length === 0) return [];
  const native = loadNativeFuzzy();
  if (native) {
    const fn = typeof native.extractAndRankListingCandidates === "function"
      ? native.extractAndRankListingCandidates
      : native.extract_and_rank_listing_candidates;
    if (typeof fn === "function") {
      try {
        const payload = anchors.map(anchor => ({
          href: String(anchor.href || ""),
          rawText: String(anchor.rawText || "")
        }));
        const result = fn.call(native, payload, Array.isArray(keywords) ? keywords.map(k => String(k)) : [], Math.max(0, Number(maxResults) || 0));
        if (Array.isArray(result)) {
          return result.map(entry => ({ href: String(entry.href || ""), text: String(entry.text || "") }));
        }
      } catch (err) { recordNativeFallback("extractAndRankListingCandidates", err); }
    }
  }
  return extractAndRankListingCandidatesFallback(anchors, keywords, maxResults);
}

export function chooseBestSteamMatchIndex(items: SteamMatchItemInput[], query: string, forceGameOnly: boolean): number {
  if (!Array.isArray(items) || items.length === 0) return -1;
  const q = String(query ?? "");
  const force = Boolean(forceGameOnly);
  const native = loadNativeFuzzy();
  if (native) {
    const fn = typeof native.chooseBestSteamMatch === "function"
      ? native.chooseBestSteamMatch
      : native.choose_best_steam_match;
    if (typeof fn === "function") {
      try {
        const payload = items.map(item => ({
          name: String(item?.name ?? ""),
          itemType: typeof item?.type === "string" ? item.type : ""
        }));
        const index = fn.call(native, payload, q, force);
        if (index === null || index === undefined) return -1;
        const numeric = Number(index);
        if (Number.isInteger(numeric) && numeric >= 0 && numeric < items.length) return numeric;
        recordNativeFallback("chooseBestSteamMatch", new Error("index nativ invalid (out-of-range / NaN)"));
      } catch (err) { recordNativeFallback("chooseBestSteamMatch", err); }
    }
  }
  return chooseBestSteamMatchIndexFallback(items, q, force);
}

export function dedupeAndRankDealsIndex(deals: Array<{ title?: unknown; popularityScore?: unknown; id?: unknown }>, maxDeals: number): number[] {
  if (!Array.isArray(deals) || deals.length === 0) return [];
  const cap = Math.max(0, Number(maxDeals) || 0);
  const candidates: DealCandidateInput[] = deals.map(deal => ({
    title: deal?.title,
    popularityScore: Number(deal?.popularityScore) || 0,
    fallbackId: String(deal?.id)
  }));
  return dedupeAndRankDealsIndexFallback(candidates, cap);
}

export function stableUpdateId(title: unknown, link: unknown): string {
  return callNativeText(native => native.stableUpdateId ?? native.stable_update_id, String(title || ""), String(link || "")) ?? stableUpdateIdFallback(title, link);
}
export function dealPassesFilters(deal: DealFilterFields, guild: DealFilterRules | null | undefined): boolean {
  return dealPassesFiltersFallback(deal, guild);
}

export function dealHash(deal: DealInfo): string {
  const store = String(deal.store);
  const steamAppId = deal.steamAppID ? String(deal.steamAppID) : "";
  const id = String(deal.id || "");
  const title = String(deal.title || "");
  const salePrice = String(deal.salePrice ?? "");
  const normalPrice = String(deal.normalPrice ?? "");
  const savings = String(deal.savings ?? "");
  return callNativeText(native => native.dealHash ?? native.deal_hash, store, steamAppId, id, title, salePrice, normalPrice, savings) ?? dealHashFallback(deal);
}

export function findGameKeys(text: unknown, games: readonly GameConfig[], maxInput: number): FuzzyMatchKeys {
  const rawText = String(text ?? "");
  return findGameKeysFallback(rawText, games, maxInput);
}
