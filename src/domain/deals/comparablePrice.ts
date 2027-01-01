import { parseNonNegativePrice } from "../../shared/priceParsing.js";
import { tr } from "../../shared/language/botLanguage.js";

export interface PricedDeal {
  salePrice?: number | string | null | undefined;
  currency?: string;
  convertedPrice?: { amount: number; currency: string };
}

export function isForeignCurrencyDeal(deal: PricedDeal, currency: string): boolean {
  const dealCurrency = String(deal.currency || "").trim().toUpperCase();
  return dealCurrency !== "" && dealCurrency !== currency.trim().toUpperCase();
}

export function comparableDealPrice(deal: PricedDeal, currency: string): number | null {
  const price = parseNonNegativePrice(deal.salePrice);
  if (price === null || price === 0 || !isForeignCurrencyDeal(deal, currency)) return price;
  const converted = deal.convertedPrice;
  return converted && converted.currency.toUpperCase() === currency.trim().toUpperCase() ? converted.amount : null;
}

export function dealPriceText(
  deal: PricedDeal,
  currency: string,
  formatPrice: (value: number, currencyCode?: string) => string
): string {
  const price = parseNonNegativePrice(deal.salePrice);
  if (price === null) return String(deal.salePrice || tr`pret indisponibil`);
  const text = formatPrice(price, String(deal.currency || currency));
  const comparable = price > 0 && isForeignCurrencyDeal(deal, currency) ? comparableDealPrice(deal, currency) : null;
  return comparable === null ? text : tr`${text} (aprox. ${formatPrice(comparable, currency)})`;
}
