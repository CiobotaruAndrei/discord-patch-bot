import type { CurrencyCode } from "../../shared/currencyTypes.js";
import type { HttpRequestOptions } from "../httpRequestTypes.js";
import type { DealInfo } from "../sourceTypes.js";
import { normalizeTitleForDedupeFallback } from "../../native/fuzzyFallbacks.js";

export type DealCurrencyCode = CurrencyCode | string | null | undefined;
export type HttpResponse<T = unknown> = { data: T };
export type HttpReq = (
  method: string,
  url: string,
  options?: HttpRequestOptions,
  retries?: number,
  backoff?: number
) => Promise<HttpResponse<unknown>>;
export type TrackInflight = <T>(map: Map<string, Promise<T>>, key: string, promise: Promise<T>) => void;
export type WithInflightTimeout = <T>(promise: Promise<T>, label: string) => Promise<T>;

function popularityOf(deal: DealInfo): number {
  return Number(deal.popularityScore) || 0;
}

function bestOfEachTitle(deals: readonly DealInfo[]): DealInfo[] {
  const best = new Map<string, DealInfo>();
  for (const deal of deals) {
    const title = normalizeTitleForDedupeFallback(deal.title) || String(deal.id);
    const kept = best.get(title);
    if (!kept || popularityOf(deal) > popularityOf(kept)) best.set(title, deal);
  }
  return [...best.values()];
}

export function dedupeAndRankDeals(deals: DealInfo[], maxDeals: number): DealInfo[] {
  const unique = [...Map.groupBy(deals, deal => deal.store ?? "").values()]
    .flatMap(bestOfEachTitle)
    .sort((left, right) => popularityOf(right) - popularityOf(left));
  return maxDeals > 0 ? unique.slice(0, maxDeals) : unique;
}
