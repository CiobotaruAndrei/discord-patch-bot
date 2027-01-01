import { timeNow } from "../shared/clock.js";
import type { LoggerFunction } from "../shared/logging.js";
import { errorMessage } from "../shared/errors.js";
import { requestOptionsFor } from "./sourcePolicies.js";
import type { ObserveSource } from "./sourceActivity.js";
import type { HttpReq } from "./deals/dealHelpers.js";
import { numberFrom, textFrom } from "../shared/plainValues.js";

type ExchangeRates = ReadonlyMap<string, number>;

const RATES_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const RATES_TTL_MS = 12 * 60 * 60_000;
const RATES_RETRY_MS = 15 * 60_000;
const RATES_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

export function parseEuroRates(xml: unknown): ExchangeRates | null {
  const rates = new Map<string, number>([["EUR", 1]]);
  for (const [, currency = "", value] of textFrom(xml).matchAll(/currency=['"]([A-Z]{3})['"]\s+rate=['"]([0-9.]+)['"]/g)) {
    const rate = numberFrom(value);
    if (Number.isFinite(rate) && rate > 0) rates.set(currency, rate);
  }
  return rates.size > 1 ? rates : null;
}

export function convertAmount(rates: ExchangeRates, amount: number, from: string, to: string): number | null {
  if (from === to) return amount;
  const fromRate = rates.get(from);
  const toRate = rates.get(to);
  if (!fromRate || !toRate || !Number.isFinite(amount)) return null;
  return Math.round((amount / fromRate) * toRate * 100) / 100;
}

export function createExchangeRates(deps: { httpReq: HttpReq; logger: LoggerFunction; observeSource: ObserveSource; now?: () => number }) {
  const now = deps.now ?? timeNow;
  let current: { rates: ExchangeRates; loadedAt: number } | null = null;
  let retryAt = 0;
  let loading: Promise<void> | null = null;

  async function refresh(): Promise<void> {
    try {
      const rates = await deps.observeSource("exchange-rates", async () => {
        const response = await deps.httpReq("GET", RATES_URL, requestOptionsFor("exchange-rates"));
        const valid = parseEuroRates(response.data);
        if (!valid) throw new Error("raspunsul nu contine cursuri valide");
        return valid;
      });
      current = { rates, loadedAt: now() };
    } catch (err) {
      retryAt = now() + RATES_RETRY_MS;
      deps.logger("WARN", "EXCHANGE_RATES", "Nu am putut actualiza cursurile valutare", errorMessage(err));
    }
  }

  async function loadRates(): Promise<ExchangeRates | null> {
    const fresh = current !== null && now() - current.loadedAt < RATES_TTL_MS;
    if (!fresh && now() >= retryAt) {
      loading ??= refresh().finally(() => { loading = null; });
      await loading;
    }
    return current && now() - current.loadedAt < RATES_MAX_AGE_MS ? current.rates : null;
  }

  return { loadRates };
}
