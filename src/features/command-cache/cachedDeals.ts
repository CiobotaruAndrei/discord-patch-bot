import type { DealInfo } from "../../sources/sourceTypes.js";

interface CachedDealsDeps {
  getDealsCacheData: (currency: string) => DealInfo[] | null;
  setDealsCache: (currency: string, deals: DealInfo[]) => void;
  fetchDeals: (options: { currency: string; fromCron?: boolean }) => Promise<DealInfo[]>;
}

export async function cachedDeals(deps: CachedDealsDeps, currency: string, fromCron = false): Promise<DealInfo[]> {
  const cached = deps.getDealsCacheData(currency);
  if (cached) return cached;
  const deals = await deps.fetchDeals(fromCron ? { currency, fromCron } : { currency });
  deps.setDealsCache(currency, deals);
  return deals;
}
