export type CurrencyCode = "USD" | "EUR" | "GBP" | "RON";
export type PriceValue = string | number;
type CurrencyPlacement = "prefix" | "suffix";

export interface CurrencyConfig {
  cc: string;
  symbol: string;
  placement: CurrencyPlacement;
}

export type CurrencyRegistry = Record<CurrencyCode, CurrencyConfig>;
