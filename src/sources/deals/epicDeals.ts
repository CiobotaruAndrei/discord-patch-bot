import { requestOptionsFor } from "../sourcePolicies.js";
import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { DealInfo } from "../sourceTypes.js";
import { UNKNOWN_DEAL_END } from "../../domain/deals/dealEndDate.js";
import { errorMessage } from "../../shared/errors.js";
import type { DealCurrencyCode, HttpReq } from "./dealHelpers.js";
import { decodeEpicFreePromotions, decodeEpicGraphqlResponse, type EpicFreePromotion } from "../responseDecoders.js";

const FREE_GAME_SCORE = 175;

interface EpicDealsDeps {
  httpReq: HttpReq;
  logger: LoggerFunction;
  EPIC_SPECIALS_LIMIT: number;
}

function epicPageLink(item: EpicFreePromotion): string {
  const slugs = [
    item.productSlug,
    ...(item.offerMappings ?? []).map(mapping => mapping.pageSlug),
    ...(item.catalogNs?.mappings ?? []).map(mapping => mapping.pageSlug)
  ];
  const slug = slugs.find(value => value && /^[a-z0-9][a-z0-9/-]*$/i.test(value))?.replace(/\/home$/, "");
  return slug ? `https://store.epicgames.com/en-US/p/${slug}` : "https://store.epicgames.com/en-US/free-games";
}

function activeFreeGameDeal(item: EpicFreePromotion, currencyCode: DealCurrencyCode, now: number): DealInfo | null {
  const { discountPrice, originalPrice, currencyCode: storeCurrency } = item.price.totalPrice;
  if (discountPrice !== 0) return null;
  const active = (item.promotions?.promotionalOffers ?? [])
    .flatMap(group => group.promotionalOffers)
    .find(offer => {
      const startsAt = Date.parse(offer.startDate ?? "");
      const endsAt = Date.parse(offer.endDate ?? "");
      return startsAt <= now && now < endsAt;
    });
  if (!active?.endDate) return null;
  const endsAt = new Date(active.endDate);
  return {
    id: `epic_${item.id}`,
    steamAppID: null,
    title: item.title,
    salePrice: "0.00",
    normalPrice: (originalPrice / 100).toFixed(2),
    savings: 100,
    store: "Epic Games",
    link: epicPageLink(item),
    popularityScore: FREE_GAME_SCORE,
    endDateStr: endsAt.toLocaleDateString("ro-RO"),
    endsAt: endsAt.toISOString(),
    extraDetails: "",
    enriched: true,
    partialStoreFeed: true,
    thumbnail: item.keyImages?.find(image => image.type === "OfferImageWide" || image.type === "Thumbnail")?.url ?? null,
    currency: String(storeCurrency || currencyCode || "USD").toUpperCase()
  };
}

export function createEpicDeals(deps: EpicDealsDeps) {
  async function fetchEpicSpecials(cc: string, currencyCode: DealCurrencyCode): Promise<DealInfo[]> {
    const { httpReq, logger, EPIC_SPECIALS_LIMIT } = deps;
    const deals: DealInfo[] = [];
    try {
      const epicQuery = `query searchStoreQuery($category: String, $count: Int, $country: String!, $locale: String, $onSale: Boolean, $withPrice: Boolean = false) { Catalog { searchStore(category: $category, count: $count, country: $country, locale: $locale, onSale: $onSale) { elements { title id urlSlug keyImages { type url } price(country: $country) @include(if: $withPrice) { totalPrice { discountPrice originalPrice currencyCode } } promotions { promotionalOffers { promotionalOffers { endDate discountSetting { discountPercentage } } } } } } } }`;
      const epicVars = {
        category: "games/edition/base|bundles/games",
        count: EPIC_SPECIALS_LIMIT,
        country: cc, locale: "en-US", onSale: true, withPrice: true
      };
      const epicRes = await httpReq("POST", "https://store.epicgames.com/graphql", {
        ...requestOptionsFor("epic-graphql-deals"),
        data: { query: epicQuery, variables: epicVars },
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Origin": "https://store.epicgames.com",
          "Referer": "https://store.epicgames.com/",
          "Content-Type": "application/json",
          "Accept": "application/json"
        }
      });

      const epicElements = decodeEpicGraphqlResponse(epicRes.data, issues => {
        logger("WARN", "DEALS_FETCH", "Raspuns Epic GraphQL invalid la decodare", { issues });
      }).data?.Catalog?.searchStore?.elements || [];
      for (const item of epicElements) {
        const priceInfo = item?.price?.totalPrice;
        if (
          !item?.id ||
          !item.title ||
          !priceInfo ||
          typeof priceInfo.originalPrice !== "number" ||
          !Number.isFinite(priceInfo.originalPrice) ||
          typeof priceInfo.discountPrice !== "number" ||
          !Number.isFinite(priceInfo.discountPrice)
        ) {
          continue;
        }
        const originalPrice = priceInfo.originalPrice;
        const discountPrice = priceInfo.discountPrice;
        const normalPrice = (originalPrice / 100).toFixed(2);
        const salePrice = (discountPrice / 100).toFixed(2);
        let savings = 0;
        if (originalPrice > 0) {
          savings = Math.max(0, Math.round(((originalPrice - discountPrice) / originalPrice) * 100));
        }
        const hybridScore = savings * 0.8 + 80.0 + 15.0;

        let thumb: string | null = null;
        if (Array.isArray(item.keyImages)) {
          const img = item.keyImages.find(i => i.type === "OfferImageWide" || i.type === "Thumbnail");
          if (img?.url) thumb = img.url;
        }
        let endDate = UNKNOWN_DEAL_END;
        let endsAt: string | undefined;
        const promos = item.promotions?.promotionalOffers?.[0]?.promotionalOffers?.[0];
        if (promos && promos.endDate) {
          const parsed = new Date(promos.endDate);
          if (!Number.isNaN(parsed.getTime())) {
            endDate = parsed.toLocaleDateString("ro-RO");
            endsAt = parsed.toISOString();
          }
        }
        const urlSlug = item.urlSlug || item.id;

        deals.push({
          id: `epic_${item.id}`,
          steamAppID: null,
          title: item.title,
          salePrice, normalPrice, savings,
          store: "Epic Games",
          link: `https://store.epicgames.com/en-US/p/${urlSlug}`,
          popularityScore: hybridScore,
          endDateStr: endDate,
          endsAt,
          extraDetails: "",
          enriched: true,
          thumbnail: thumb,
          currency: String(priceInfo.currencyCode || currencyCode || "USD").toUpperCase()
        });
      }
    } catch (err) {
      logger("WARN", "DEALS_FETCH", "Eroare Epic GraphQL", errorMessage(err));
    }
    return deals.length ? deals : fetchEpicFreeGames(cc, currencyCode);
  }

  async function fetchEpicFreeGames(cc: string, currencyCode: DealCurrencyCode): Promise<DealInfo[]> {
    try {
      const url = new URL("https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions");
      url.searchParams.set("locale", "en-US");
      url.searchParams.set("country", cc);
      url.searchParams.set("allowCountries", cc);
      const response = await deps.httpReq("GET", url.toString(), requestOptionsFor("epic-free-promotions"));
      return decodeEpicFreePromotions(response.data).flatMap(item => {
        const deal = activeFreeGameDeal(item, currencyCode, timeNow());
        return deal ? [deal] : [];
      });
    } catch (err) {
      deps.logger("WARN", "DEALS_FETCH", "Eroare Epic freeGamesPromotions", errorMessage(err));
      return [];
    }
  }

  return { fetchEpicSpecials };
}
