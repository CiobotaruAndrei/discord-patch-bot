export interface DealFilterFields {
  store?: string;
  salePrice?: string | number | undefined;
  savings?: string | number;
}

export interface DealFilterRules {
  minDiscountPercent?: number;
  includeFreeGames?: boolean;
  includePaidDiscounts?: boolean;
  maxAbsolutePrice?: number | null;
  enabledStores?: string[];
}
