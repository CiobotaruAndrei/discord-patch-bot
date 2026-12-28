import type { DealInfo } from "../../sources/sourceTypes.js";
import { tr } from "../../shared/language/botLanguage.js";

export function discountRebaseline(): { seenHashVersionDiscounts: number; pendingDiscounts: never[] } {
  return { seenHashVersionDiscounts: 0, pendingDiscounts: [] };
}

export const DISCOUNT_STORES = ["Steam", "Epic Games", "GOG"] as const;

const STORES_BEFORE_TRACKING = ["Steam", "Epic Games"] as const;

export function baselinedDiscountStores(stored: unknown): readonly unknown[] {
  return Array.isArray(stored) ? stored : STORES_BEFORE_TRACKING;
}

export function confirmedDiscountStores(deals: readonly DealInfo[]): ReadonlySet<string> {
  return new Set(deals.flatMap(deal => deal.store && deal.partialStoreFeed !== true ? [deal.store] : []));
}

export function missingDiscountStores(deals: readonly DealInfo[]): string[] {
  const confirmed = confirmedDiscountStores(deals);
  return DISCOUNT_STORES.filter(store => !confirmed.has(store));
}

export function incompleteStoresNote(deals: readonly DealInfo[]): string {
  const missing = missingDiscountStores(deals);
  return missing.length ? tr`Nu a raspuns complet: ${missing.join(", ")}; pot lipsi oferte de acolo.` : "";
}

export function steamDealsMissing(deals: readonly DealInfo[]): boolean {
  return deals.length > 0 && !deals.some(deal => deal.store === "Steam");
}
