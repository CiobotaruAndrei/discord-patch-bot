export function discountRebaseline(): { seenHashVersionDiscounts: number; pendingDiscounts: never[] } {
  return { seenHashVersionDiscounts: 0, pendingDiscounts: [] };
}
