import type { CurrencyCode } from "../../shared/currencyTypes.js";
import type { HttpRequestOptions } from "../httpRequestTypes.js";
import type { DealInfo } from "../sourceTypes.js";
import { dedupeAndRankDealsIndex } from "../../native/fuzzy.js";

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

export function dedupeAndRankDeals(deals: DealInfo[], maxDeals: number): DealInfo[] {
  const unique = [...Map.groupBy(deals, deal => deal.store ?? "").values()]
    .flatMap(sameStore => dedupeAndRankDealsIndex(sameStore, 0).map(index => sameStore[index]))
    .sort((left, right) => (Number(right.popularityScore) || 0) - (Number(left.popularityScore) || 0));
  return maxDeals > 0 ? unique.slice(0, maxDeals) : unique;
}
