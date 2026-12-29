import type { LoggerFunction } from "../../shared/logging.js";
import { requestOptionsFor } from "../sourcePolicies.js";
import type { DealInfo } from "../sourceTypes.js";
import { UNKNOWN_DEAL_END } from "../../domain/deals/dealEndDate.js";
import { errorMessage } from "../../shared/errors.js";
import type { DealCurrencyCode, HttpReq } from "./dealHelpers.js";
import { decodeGogCatalog, type GogProduct } from "../responseDecoders.js";

const GOG_RATING_SCALE = 50;

interface GogDealsDeps {
  httpReq: HttpReq;
  logger: LoggerFunction;
  GOG_SPECIALS_LIMIT: number;
}

function gogDeal(product: GogProduct): DealInfo[] {
  const sale = Number(product.price.finalMoney.amount);
  const normal = Number(product.price.baseMoney.amount);
  if (!Number.isFinite(sale) || !Number.isFinite(normal) || normal <= 0 || sale < 0 || sale >= normal) return [];
  const savings = Math.round(((normal - sale) / normal) * 100);
  const reviews = product.reviewsCount ?? 0;
  const quality = reviews > 0 ? Math.min(100, Math.round(((product.reviewsRating ?? 0) / GOG_RATING_SCALE) * 100)) : 0;
  return [{
    id: `gog_${product.id}`,
    steamAppID: null,
    title: product.title,
    salePrice: sale.toFixed(2),
    normalPrice: normal.toFixed(2),
    savings,
    store: "GOG",
    link: `https://www.gog.com/en/game/${product.slug}`,
    popularityScore: savings * 0.8 + (reviews > 0 ? quality : 50) + Math.min(25, Math.floor(reviews / 1000)),
    totalReviews: reviews,
    qualityScore: quality,
    endDateStr: UNKNOWN_DEAL_END,
    endsAt: null,
    extraDetails: "",
    enriched: true,
    thumbnail: product.coverHorizontal ?? null,
    currency: product.price.finalMoney.currency.toUpperCase()
  }];
}

export function createGogDeals({ httpReq, logger, GOG_SPECIALS_LIMIT }: GogDealsDeps) {
  async function fetchGogSpecials(cc: string, currencyCode: DealCurrencyCode): Promise<DealInfo[]> {
    const url = new URL("https://catalog.gog.com/v1/catalog");
    url.searchParams.set("limit", String(GOG_SPECIALS_LIMIT));
    url.searchParams.set("order", "desc:trending");
    url.searchParams.set("discounted", "eq:true");
    url.searchParams.set("productType", "in:game,pack");
    url.searchParams.set("countryCode", cc);
    url.searchParams.set("locale", "en-US");
    url.searchParams.set("currencyCode", String(currencyCode || "USD").toUpperCase());
    try {
      const response = await httpReq("GET", url.toString(), requestOptionsFor("gog-catalog-deals"));
      return decodeGogCatalog(response.data).flatMap(gogDeal);
    } catch (err) {
      logger("WARN", "DEALS_FETCH", "Eroare catalog GOG", errorMessage(err));
      return [];
    }
  }

  return { fetchGogSpecials };
}
