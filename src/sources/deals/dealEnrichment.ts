import { requestOptionsFor } from "../sourcePolicies.js";
import { createExpiringMemory } from "../../shared/expiringMemory.js";
import { createSharedRequests } from "../../shared/sharedRequests.js";
import type { CurrencyConfig } from "../../shared/currencyTypes.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { DealInfo } from "../sourceTypes.js";
import { errorMessage } from "../../shared/errors.js";
import { decodeSteamDetailsResponse } from "../responseDecoders.js";
import type { DealCurrencyCode, HttpReq, WithInflightTimeout } from "./dealHelpers.js";
import { textFrom } from "../../shared/plainValues.js";
import { steamStoreUrl } from "../steam/steamStoreLinks.js";

interface DealEnrichmentDeps {
  httpReq: HttpReq;
  logger: LoggerFunction;
  getCurrencyConfig: (code?: DealCurrencyCode) => CurrencyConfig;
  withInflightTimeout: WithInflightTimeout;
  extractOfferEndFromHtml: (html: unknown) => string | null;
  ENRICHED_DEAL_CACHE_TTL_MS: number;
  ENRICHED_DEAL_CACHE_MAX_SIZE: number;
}

function withDetails(deal: DealInfo, details: DealInfo): DealInfo {
  return {
    ...deal,
    extraDetails: details.extraDetails,
    endDateStr: deal.endsAt ? deal.endDateStr : details.endDateStr,
    enriched: details.enriched
  };
}

export function createDealEnrichment(deps: DealEnrichmentDeps) {
  const enrichedDeals = createExpiringMemory<DealInfo>({ ttlMs: deps.ENRICHED_DEAL_CACHE_TTL_MS, maxEntries: deps.ENRICHED_DEAL_CACHE_MAX_SIZE });
  const enrichOnce = createSharedRequests<DealInfo>();

  async function enrichDealData(deal: DealInfo, currencyCode?: DealCurrencyCode): Promise<DealInfo> {
    const {
      getCurrencyConfig,
      httpReq,
      logger,
      withInflightTimeout,
      extractOfferEndFromHtml
    } = deps;
    const currency = String(currencyCode || "USD").toUpperCase();
    if (deal.enriched) return deal;

    const key = `${deal.id || deal.link || `${deal.store ?? ""}:${deal.title ?? ""}`}:${currency}`;
    const cached = enrichedDeals.get(key);
    if (cached) return withDetails(deal, cached);

    const details = await enrichOnce(key, () => withInflightTimeout((async () => {
      const enriched: DealInfo = { ...deal };
      let complete = true;
      const appId = enriched.store === "Steam" && enriched.steamAppID ? String(enriched.steamAppID) : null;
      if (appId) {
        const storeLink = enriched.link || steamStoreUrl(appId);
        const cfg = getCurrencyConfig(currency);
        try {
          let htmlUrl: string;
          try {
            const u = new URL(storeLink);
            u.searchParams.set("cc", cfg.cc);
            u.searchParams.set("l", "english");
            htmlUrl = u.href;
          } catch {

            htmlUrl = `${storeLink}?cc=${cfg.cc}&l=english`;
          }
          const detailsUrl = new URL("https://store.steampowered.com/api/appdetails");
          detailsUrl.searchParams.set("appids", appId);
          detailsUrl.searchParams.set("cc", cfg.cc);
          detailsUrl.searchParams.set("l", "english");
          const [detailsRes, htmlRes] = await Promise.all([
            httpReq("GET", detailsUrl.toString(),
              requestOptionsFor("deal-enrichment-appdetails")).catch(e => {
                logger("WARN", "STEAM_ENRICH", `appdetails fail appID ${appId}`, errorMessage(e));
                return null;
              }),
            httpReq("GET", htmlUrl, {
              ...requestOptionsFor("deal-enrichment-store-html"),
              headers: { "Cookie": "birthtime=283993201; mature_content=1;" }
            }).catch(e => {
              logger("WARN", "STEAM_ENRICH", `html fetch fail appID ${appId}`, errorMessage(e));
              return null;
            })
          ]);

          complete = detailsRes !== null && htmlRes !== null;
          const data = detailsRes ? decodeSteamDetailsResponse(detailsRes.data)[appId]?.data : undefined;
          if (data && data.platforms) {
            const platformList = [
              data.platforms.windows ? "Win" : "",
              data.platforms.mac ? "Mac" : "",
              data.platforms.linux ? "Lin" : ""
            ].filter(Boolean);
            if (platformList.length > 0) enriched.extraDetails = platformList.join(", ");
          }
          if (htmlRes?.data && !enriched.endsAt) {
            const end = extractOfferEndFromHtml(textFrom(htmlRes.data));
            if (end) enriched.endDateStr = end;
          }
        } catch (e) {
          complete = false;
          logger("WARN", "STEAM_ENRICH", `Eroare enrich oferta Steam appID ${appId}`, errorMessage(e));
        }
      }
      if (!complete) return enriched;
      enriched.enriched = true;
      enrichedDeals.set(key, enriched);
      return enriched;
    })(), `enrichDealData(${key})`));
    return withDetails(deal, details);
  }

  return { cleanEnrichedCache: enrichedDeals.sweep, getEnrichedCacheSize: enrichedDeals.size, enrichDealData };
}
