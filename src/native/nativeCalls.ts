import type { DealInfo } from "../sources/sourceTypes.js";
import { loadNativeAddon, type NativeAddon, type NativeYaraRulesetInfo } from "./nativeAddon.js";
import { recordNativeFallback, type NativeFallbackFunction } from "./nativeFallbackMetrics.js";
import {
  cleanTextFallback,
  dealHashFallback,
  extractAndRankListingCandidatesFallback,
  stableUpdateIdFallback,
  type ListingAnchorInput,
  type RankedListingResult
} from "./typescriptFallbacks.js";
import { textFrom } from "../shared/plainValues.js";

function accepted<Result>(name: NativeFallbackFunction, result: Result | null): Result | null {
  if (result === null) recordNativeFallback(name, new Error("raport nativ invalid"));
  return result;
}

export function callNative<Raw, Result>(
  name: NativeFallbackFunction,
  call: (addon: NativeAddon) => Raw | undefined,
  read: (raw: Raw) => Result | null
): Result | null {
  const addon = loadNativeAddon();
  if (!addon) return null;
  try {
    const raw = call(addon);
    return raw === undefined ? null : accepted(name, read(raw));
  } catch (error) {
    recordNativeFallback(name, error);
    return null;
  }
}

export async function callNativeAsync<Raw, Result>(
  name: NativeFallbackFunction,
  call: (addon: NativeAddon) => Promise<Raw> | undefined,
  read: (raw: Raw) => Result | null
): Promise<Result | null> {
  const addon = loadNativeAddon();
  if (!addon) return null;
  try {
    const running = call(addon);
    return running === undefined ? null : accepted(name, read(await running));
  } catch (error) {
    recordNativeFallback(name, error);
    return null;
  }
}

export function nativeYaraRuleset(): NativeYaraRulesetInfo | null {
  return loadNativeAddon()?.yaraRulesetInfo?.() ?? null;
}

export function loadNativeYaraRules(source: string): NativeYaraRulesetInfo | null {
  return loadNativeAddon()?.loadYaraRules?.(source) ?? null;
}

export function cleanText(value: unknown): string {
  return loadNativeAddon()?.cleanText?.(textFrom(value)) ?? cleanTextFallback(value);
}

export function stableUpdateId(title: unknown, link: unknown): string {
  return loadNativeAddon()?.stableUpdateId?.(textFrom(title), textFrom(link)) ?? stableUpdateIdFallback(title, link);
}

export function dealHash(deal: DealInfo): string {
  return loadNativeAddon()?.dealHash?.(
    textFrom(deal.store),
    deal.steamAppID ? String(deal.steamAppID) : "",
    String(deal.id || ""),
    String(deal.title || ""),
    String(deal.salePrice ?? ""),
    String(deal.normalPrice ?? ""),
    String(deal.savings ?? "")
  ) ?? dealHashFallback(deal);
}

export function extractAndRankListingCandidates(
  anchors: readonly ListingAnchorInput[],
  keywords: readonly string[],
  maxResults: number
): RankedListingResult[] {
  if (anchors.length === 0) return [];
  const payload = anchors.map(anchor => ({ href: String(anchor.href || ""), rawText: String(anchor.rawText || "") }));
  const limit = Math.max(0, Number(maxResults) || 0);
  return callNative(
    "extractAndRankListingCandidates",
    addon => addon.extractAndRankListingCandidates?.(payload, keywords.map(String), limit),
    ranked => Array.isArray(ranked) ? ranked.map(entry => ({ href: String(entry.href || ""), text: String(entry.text || "") })) : null
  ) ?? extractAndRankListingCandidatesFallback(anchors, keywords, maxResults);
}
