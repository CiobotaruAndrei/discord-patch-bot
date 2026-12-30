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
  extractAndRankListingCandidatesFallback,
  stableUpdateIdFallback,
  type ListingAnchorInput,
  type RankedListingResult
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
  ensureNativeFuzzy,
  extractAndRankListingCandidatesFallback,
  getNativeFallbackTotals,
  getNativeFuzzy,
  isRustFuzzyAvailable,
  missingCriticalNativeExports,
  nativeFallbackAllowed,
  recordNativeFallback,
  stableUpdateIdFallback
};
export type { ListingAnchorInput };

export function cleanText(value: unknown): string {
  return callNativeText(native => native.cleanText ?? native.clean_text, String(value || "")) ?? cleanTextFallback(value);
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

export function stableUpdateId(title: unknown, link: unknown): string {
  return callNativeText(native => native.stableUpdateId ?? native.stable_update_id, String(title || ""), String(link || "")) ?? stableUpdateIdFallback(title, link);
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
