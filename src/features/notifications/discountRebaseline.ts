import type { DealInfo } from "../../sources/sourceTypes.js";

export function discountRebaseline(): { seenHashVersionDiscounts: number; pendingDiscounts: never[] } {
  return { seenHashVersionDiscounts: 0, pendingDiscounts: [] };
}

export function steamDealsMissing(deals: readonly DealInfo[]): boolean {
  return deals.length > 0 && deals.every(deal => deal.store === "Epic Games");
}
