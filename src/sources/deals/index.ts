import { createSharedRequests } from "../../shared/sharedRequests.js";
import type { CurrencyConfig } from "../../shared/currencyTypes.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { DealInfo, FetchDealsOptions } from "../sourceTypes.js";
import type { DealsApi } from "../sourceApis.js";
import type { DealCurrencyCode, HttpReq, WithInflightTimeout } from "./dealHelpers.js";
import { dedupeAndRankDeals } from "./dealHelpers.js";
import type { ObserveSource } from "../sourceActivity.js";
import { createSteamDeals } from "./steamDeals.js";
import { createEpicDeals } from "./epicDeals.js";
import { createGogDeals } from "./gogDeals.js";
import { createDealEnrichment } from "./dealEnrichment.js";
import { convertAmount, createExchangeRates } from "../exchangeRates.js";
import { isForeignCurrencyDeal } from "../../domain/deals/comparablePrice.js";
import { parseNonNegativePrice } from "../../shared/priceParsing.js";

interface DealsDeps {
  logger: LoggerFunction;
  getCurrencyConfig: (code?: DealCurrencyCode) => CurrencyConfig;
  STEAM_REVIEW_BATCH_SIZE: number;
  STEAM_REVIEW_BATCH_DELAY_MS: number;
  ENRICHED_DEAL_CACHE_TTL_MS: number;
  ENRICHED_DEAL_CACHE_MAX_SIZE: number;
  STEAM_SPECIALS_LIMIT: number;
  EPIC_SPECIALS_LIMIT: number;
  GOG_SPECIALS_LIMIT: number;
  MAX_DEALS: number;
  httpReq: HttpReq;
  withInflightTimeout: WithInflightTimeout;
  extractOfferEndFromHtml: (html: unknown) => string | null;
  observeSource: ObserveSource;
}

function createDeals(d: DealsDeps): DealsApi {
  const deps = { ...d };
  const shareDeals = createSharedRequests<DealInfo[]>(context => deps.logger("INFO", "FETCH_COALESCE", `Refolosesc fetchDeals în curs (context=${context})`));

  const { fetchSteamReviewData, fetchSteamSpecials, fetchAppPrices } = createSteamDeals({
    httpReq: deps.httpReq,
    logger: deps.logger,
    observeSource: deps.observeSource,
    STEAM_SPECIALS_LIMIT: deps.STEAM_SPECIALS_LIMIT,
    STEAM_REVIEW_BATCH_SIZE: deps.STEAM_REVIEW_BATCH_SIZE,
    STEAM_REVIEW_BATCH_DELAY_MS: deps.STEAM_REVIEW_BATCH_DELAY_MS
  });

  const { fetchEpicSpecials } = createEpicDeals({
    httpReq: deps.httpReq,
    logger: deps.logger,
    EPIC_SPECIALS_LIMIT: deps.EPIC_SPECIALS_LIMIT
  });

  const { fetchGogSpecials } = createGogDeals({
    httpReq: deps.httpReq,
    logger: deps.logger,
    GOG_SPECIALS_LIMIT: deps.GOG_SPECIALS_LIMIT
  });

  const {
    cleanEnrichedCache,
    getEnrichedCacheSize,
    enrichDealData
  } = createDealEnrichment({
    httpReq: deps.httpReq,
    logger: deps.logger,
    getCurrencyConfig: deps.getCurrencyConfig,
    withInflightTimeout: deps.withInflightTimeout,
    extractOfferEndFromHtml: deps.extractOfferEndFromHtml,
    ENRICHED_DEAL_CACHE_TTL_MS: deps.ENRICHED_DEAL_CACHE_TTL_MS,
    ENRICHED_DEAL_CACHE_MAX_SIZE: deps.ENRICHED_DEAL_CACHE_MAX_SIZE
  });

  const exchangeRates = createExchangeRates({ httpReq: deps.httpReq, logger: deps.logger, observeSource: deps.observeSource });

  async function withConvertedPrices(deals: DealInfo[], currencyCode: DealCurrencyCode): Promise<DealInfo[]> {
    const target = String(currencyCode || "USD").toUpperCase();
    if (!deals.some(deal => isForeignCurrencyDeal(deal, target))) return deals;
    const rates = await exchangeRates.loadRates();
    if (!rates) return deals;
    return deals.map(deal => {
      const price = parseNonNegativePrice(deal.salePrice);
      if (price === null || !isForeignCurrencyDeal(deal, target)) return deal;
      const amount = convertAmount(rates, price, String(deal.currency).toUpperCase(), target);
      return amount === null ? deal : { ...deal, convertedPrice: { amount, currency: target } };
    });
  }

  async function fetchSteamAppPrices(appIds: readonly string[], currencyCode: DealCurrencyCode): Promise<DealInfo[]> {
    return withConvertedPrices(await fetchAppPrices(appIds, deps.getCurrencyConfig(currencyCode).cc), currencyCode);
  }

  async function _fetchDealsImpl(currencyCode: DealCurrencyCode): Promise<DealInfo[]> {
    const { getCurrencyConfig, MAX_DEALS } = deps;
    const cfg = getCurrencyConfig(currencyCode);
    const cc = cfg.cc;

    const [steamSpecials, epicSpecials, gogSpecials] = await Promise.all([
      fetchSteamSpecials(cc, currencyCode),
      fetchEpicSpecials(cc, currencyCode),
      fetchGogSpecials(cc, currencyCode)
    ]);
    const deals = await withConvertedPrices([...steamSpecials, ...epicSpecials, ...gogSpecials], currencyCode);

    const finalTop = dedupeAndRankDeals(deals, MAX_DEALS);
    if (!finalTop.length) throw new Error("Fără oferte valide.");
    return finalTop;
  }

  async function fetchDeals(opts: FetchDealsOptions = {}): Promise<DealInfo[]> {
    const { withInflightTimeout } = deps;
    const currency = String(opts.currency || "USD").toUpperCase();
    const contextKey = `${opts.fromCron ? "cron" : "manual"}:${currency}`;
    return shareDeals(contextKey, () => withInflightTimeout(_fetchDealsImpl(currency), `fetchDeals(${contextKey})`));
  }

  return {
      fetchSteamReviewData,
      cleanEnrichedCache,
      getEnrichedCacheSize,
      enrichDealData,
      fetchDeals,
      fetchSteamAppPrices
    };
}

const dealsSourceModule = {
  createDeals
};

export default dealsSourceModule;
