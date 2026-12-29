import { memberOf } from "./unknownValues.js";
import type { ExactKeys, Proven } from "./dependencyKeyContract.js";
import type { CurrencyCode, CurrencyConfig, CurrencyRegistry, PriceValue } from "./currencyTypes.js";

export class SchemaDriftError extends Error {
  code: "SCHEMA_DRIFT";
  source: string;

  constructor(message: string, source?: string) {
    super(message);
    this.name = "SchemaDriftError";
    this.code = "SCHEMA_DRIFT";
    this.source = source || "unknown";
  }
}

export const SUPPORTED_CURRENCIES: CurrencyRegistry = {
  USD: { cc: "US", symbol: "$", placement: "prefix" },
  EUR: { cc: "DE", symbol: "€", placement: "prefix" },
  GBP: { cc: "GB", symbol: "£", placement: "prefix" },
  RON: { cc: "RO", symbol: " lei", placement: "suffix" }
};
export const DEFAULT_CURRENCY: CurrencyCode = "USD";
const CURRENCY_CODES = ["USD", "EUR", "GBP", "RON"] as const satisfies readonly CurrencyCode[];

export type CurrencyCodesComplete = Proven<ExactKeys<CurrencyRegistry, typeof CURRENCY_CODES>>;

export function resolveCurrencyCode(code?: string | null): CurrencyCode {
  return memberOf(CURRENCY_CODES, String(code || "").toUpperCase()) ?? DEFAULT_CURRENCY;
}

export function getCurrencyConfig(code?: CurrencyCode | string | null): CurrencyConfig {
  return SUPPORTED_CURRENCIES[resolveCurrencyCode(code)];
}

export function formatPrice(value: PriceValue, currencyCode?: CurrencyCode | string | null): string {
  const cfg = getCurrencyConfig(currencyCode);
  const num = Number(value);
  const formatted = Number.isFinite(num) ? num.toFixed(2) : "—";
  return cfg.placement === "prefix"
    ? `${cfg.symbol}${formatted}`
    : `${formatted}${cfg.symbol}`;
}
