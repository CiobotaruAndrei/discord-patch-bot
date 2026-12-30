import { waitFor } from "../../shared/wait.js";
import { requestOptionsFor, SOURCE_POLICIES } from "../sourcePolicies.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { DealInfo, SteamReviewData } from "../sourceTypes.js";
import { UNKNOWN_DEAL_END } from "../../domain/deals/dealEndDate.js";
import type { ObserveSource } from "../sourceActivity.js";
import { errorMessage } from "../../shared/errors.js";
import type { DealCurrencyCode, HttpReq } from "./dealHelpers.js";
import { decodeSteamPriceBatch, decodeSteamReviewResponse, decodeSteamSpecials } from "../responseDecoders.js";
import { steamStoreUrl } from "../steam/steamStoreLinks.js";

const STEAM_PRICE_BATCH_SIZE = 100;
const EVERY_REVIEW = 1;
const STORE_PAGES: ReadonlyMap<number, "sub" | "bundle"> = new Map([[1, "sub"], [2, "bundle"]]);
const NO_REVIEWS: SteamReviewData = { totalReviews: 0, qualityPercent: 0, success: false };

interface SteamDealsDeps {
  httpReq: HttpReq;
  logger: LoggerFunction;
  STEAM_SPECIALS_LIMIT: number;
  STEAM_REVIEW_BATCH_SIZE: number;
  STEAM_REVIEW_BATCH_DELAY_MS: number;
  observeSource: ObserveSource;
}

export function createSteamDeals(deps: SteamDealsDeps) {
  function steamReviewsUrl(appId: string | number): string {
    const url = new URL("https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/");
    url.searchParams.set("input_json", JSON.stringify({ appid: Number(appId), languages: ["all"], purchase_type: EVERY_REVIEW, num_per_page: 1 }));
    return url.href;
  }

  async function fetchSteamReviewData(appId: string | number): Promise<SteamReviewData> {
    const { httpReq, logger, observeSource } = deps;
    try {
      const summary = await observeSource("steam-reviews", async () => {
        const res = await httpReq("GET",
          steamReviewsUrl(appId),
          requestOptionsFor("steam-reviews"), SOURCE_POLICIES["steam-reviews"].retries, SOURCE_POLICIES["steam-reviews"].retryDelayMs);
        return decodeSteamReviewResponse(res.data).response?.query_summary;
      }, found => found ? null : new Error("raspunsul nu contine recenzii"));
      if (summary) {
        const totalReviews = summary.total_reviews || 0;
        const positiveReviews = summary.total_positive || 0;
        const qualityPercent = totalReviews > 0 ? Math.round((positiveReviews / totalReviews) * 100) : 0;
        return { totalReviews, qualityPercent, success: true };
      }
      return { totalReviews: 0, qualityPercent: 0, success: false };
    } catch (err) {
      logger("WARN", "STEAM_REVIEW", `Eroare preluare review Steam appID ${appId}`, errorMessage(err));
      return { totalReviews: 0, qualityPercent: 0, success: false };
    }
  }

  async function fetchSteamSpecials(cc: string, currencyCode: DealCurrencyCode): Promise<DealInfo[]> {
    const {
      httpReq,
      logger,
      STEAM_SPECIALS_LIMIT,
      STEAM_REVIEW_BATCH_SIZE,
      STEAM_REVIEW_BATCH_DELAY_MS
    } = deps;
    const deals: DealInfo[] = [];
    try {
      const steamRes = await httpReq("GET",
        `https://store.steampowered.com/api/featuredcategories/?cc=${cc}&l=english`,
        requestOptionsFor("steam-featured-deals"));
      const steamSpecials = decodeSteamSpecials(steamRes.data)
        .filter(
          item =>
            typeof item.original_price === "number" &&
            Number.isFinite(item.original_price) &&
            typeof item.final_price === "number" &&
            Number.isFinite(item.final_price)
        )
        .slice(0, STEAM_SPECIALS_LIMIT);

      const reviewsData: SteamReviewData[] = [];
      for (let i = 0; i < steamSpecials.length; i += STEAM_REVIEW_BATCH_SIZE) {
        const chunk = steamSpecials.slice(i, i + STEAM_REVIEW_BATCH_SIZE);
        const chunkPromises = chunk.map(item => STORE_PAGES.has(item.type ?? 0) ? NO_REVIEWS : fetchSteamReviewData(item.id));
        const chunkResults = await Promise.all(chunkPromises);
        reviewsData.push(...chunkResults);
        const isLastBatch = i + STEAM_REVIEW_BATCH_SIZE >= steamSpecials.length;
        if (STEAM_REVIEW_BATCH_DELAY_MS > 0 && !isLastBatch) {
          await waitFor(STEAM_REVIEW_BATCH_DELAY_MS);
        }
      }

      for (let i = 0; i < steamSpecials.length; i++) {
        const item = steamSpecials[i];
        const revData = reviewsData[i];
        if (
          typeof item.original_price !== "number" ||
          !Number.isFinite(item.original_price) ||
          typeof item.final_price !== "number" ||
          !Number.isFinite(item.final_price)
        ) {
          continue;
        }
        const originalCents = item.original_price;
        const finalCents = item.final_price;
        const normalPrice = (originalCents / 100).toFixed(2);
        const salePrice = (finalCents / 100).toFixed(2);

        const rawSavings = item.discount_percent || 0;
        const derivedSavings = rawSavings > 0
          ? rawSavings
          : (originalCents > 0 && finalCents < originalCents
              ? Math.round(((originalCents - finalCents) / originalCents) * 100)
              : 0);
        const savings = Math.max(0, Math.min(100, derivedSavings));
        const wSavings = savings * 0.8;
        const wQuality = revData.success ? revData.qualityPercent * 1.0 : 50;
        const wBonus = revData.success ? Math.min(25, Math.floor(revData.totalReviews / 1000)) : 0;
        const hybridScore = wSavings + wQuality + wBonus;
        const endsAt = item.discount_expiration ? new Date(item.discount_expiration * 1000) : null;
        const packagePage = STORE_PAGES.get(item.type ?? 0);
        deals.push({
          id: packagePage ? `steam_${packagePage}_${item.id}` : `steam_${item.id}`,
          steamAppID: packagePage ? null : item.id,
          title: item.name ?? undefined,
          salePrice, normalPrice, savings,
          store: "Steam",
          link: steamStoreUrl(item.id, packagePage ?? "app"),
          popularityScore: hybridScore,
          totalReviews: revData.totalReviews,
          qualityScore: revData.success ? revData.qualityPercent : 0,
          endDateStr: endsAt ? endsAt.toLocaleDateString("ro-RO") : UNKNOWN_DEAL_END,
          endsAt: endsAt?.toISOString() ?? null,
          extraDetails: "",
          enriched: packagePage !== undefined,
          thumbnail: item.header_image || null,
          currency: String(item.currency || currencyCode || "USD").toUpperCase()
        });
      }
    } catch (err) {
      logger("WARN", "DEALS_FETCH", "Eroare Steam API", errorMessage(err));
    }
    return deals;
  }

  async function fetchAppPrices(appIds: readonly string[], cc: string): Promise<DealInfo[]> {
    const ids = Array.from(new Set(appIds.filter(id => /^\d+$/.test(id))));
    const deals: DealInfo[] = [];
    for (let index = 0; index < ids.length; index += STEAM_PRICE_BATCH_SIZE) {
      const url = new URL("https://store.steampowered.com/api/appdetails");
      url.searchParams.set("appids", ids.slice(index, index + STEAM_PRICE_BATCH_SIZE).join(","));
      url.searchParams.set("filters", "price_overview");
      url.searchParams.set("cc", cc);
      url.searchParams.set("l", "english");
      const response = await deps.httpReq("GET", url.toString(), requestOptionsFor("steam-price-batch"));
      for (const price of decodeSteamPriceBatch(response.data)) {
        deals.push({
          id: `steam_${price.appId}`,
          steamAppID: price.appId,
          salePrice: (price.final / 100).toFixed(2),
          normalPrice: (price.initial / 100).toFixed(2),
          savings: price.discountPercent,
          store: "Steam",
          link: steamStoreUrl(price.appId),
          currency: price.currency
        });
      }
    }
    return deals;
  }

  return { fetchSteamReviewData, fetchSteamSpecials, fetchAppPrices };
}
