import test from "node:test";
import assert from "node:assert/strict";
import * as cheerio from "cheerio";

import { createSteamUpdates } from "../../sources/updates/steamUpdates.js";
import { createContentNormalization } from "../../infra/http/contentNormalization.js";
import type { NormalizedUpdate } from "../../sources/sourceTypes.js";
import type { HttpReq } from "../../sources/deals/dealHelpers.js";
import { createListingUpdates } from "../../sources/updates/listingUpdates.js";
import attachDeals from "../../sources/deals/index.js";
import attachSteam from "../../sources/steam/index.js";
import { runConcurrent } from "../../shared/concurrentWork.js";



class TestSchemaDriftError extends Error {
  source?: string;

  constructor(message: string, source?: string) {
    super(message);
    this.source = source;
  }
}

const { normalizeUpdate, cleanText } = createContentNormalization({ cheerio, maxHtmlBytes: 1_000_000 });

test("updates source rejects Steam newsitems without gid", async () => {
  const context = {
    conditionalGet: async (_url: string, parse: (data: unknown) => NormalizedUpdate | Promise<NormalizedUpdate>) => parse({
      appnews: {
        newsitems: [{
          feed_type: 1,
          url: "https://steamcommunity.com/games/730/announcements/detail/1",
          title: "Patch notes",
          contents: "bugfix update",
          date: 1_700_000_000
        }]
      }
    }),
    normalizeUpdate,
    cleanText
  };
  const runtime = createSteamUpdates(context);

  await assert.rejects(
    () => runtime.fetchSteamUpdate({ key: "cs2", name: "Counter-Strike 2", appId: "730" }),
    /gid/
  );
});

test("updates source reports schema drift when listing HTML has no valid anchors", async () => {
  const logs: Array<{ level: string; context: string; message: string }> = [];
  const context = {
    httpReq: async () => ({ data: "<html><body><main>No articles here</main></body></html>" }),
    safeCheerioLoad: (html: unknown) => cheerio.load(String(html || "")),
    cleanText,
    normalizeUpdate,
    logger: (level: string, context: string, message: string) => logs.push({ level, context, message }),
    SchemaDriftError: TestSchemaDriftError
  };
  const runtime = createListingUpdates({ ...context, runConcurrent, FETCH_CONCURRENCY_LISTING: 2 });

  await assert.rejects(
    () => runtime.fetchListingBasedUpdate({
      key: "vendor",
      name: "Vendor",
      listingUrl: "https://example.com/news",
      baseUrl: "https://example.com",
      articleHrefRegex: "/news/"
    }),
    (err: unknown) => err instanceof TestSchemaDriftError
      && (err as TestSchemaDriftError).source === "listing:vendor"
  );
  assert.equal(logs.length, 0);
});

function makeDealsContext(httpReq: HttpReq) {
  const context = {
    logger() {},
    getCurrencyConfig: () => ({ cc: "US", symbol: "$", placement: "prefix" as const }),
    httpReq,
    trackInflight: <T>(map: Map<string, Promise<T>>, key: string, promise: Promise<T>) => {
      map.set(key, promise);
      promise.finally(() => {
        if (map.get(key) === promise) map.delete(key);
      }).catch(() => undefined);
    },
    withInflightTimeout: <T>(promise: Promise<T>) => promise,
    extractOfferEndFromHtml: () => null,
    STEAM_REVIEW_BATCH_SIZE: 5,
    STEAM_REVIEW_BATCH_DELAY_MS: 0,
    ENRICHED_DEAL_CACHE_TTL_MS: 60_000,
    ENRICHED_DEAL_CACHE_MAX_SIZE: 20,
    STEAM_SPECIALS_LIMIT: 10,
    EPIC_SPECIALS_LIMIT: 10,
    GOG_SPECIALS_LIMIT: 10,
    MAX_DEALS: 10
  };
  return attachDeals.createDeals(context);
}

test("deals source rejects empty or malformed upstream deal shapes", async () => {
  const context = makeDealsContext(async (_method, url) => {
    if (String(url).includes("featuredcategories")) return { data: { specials: { items: [] } } };
    return {
      data: {
        data: {
          Catalog: {
            searchStore: {
              elements: [{ id: "epic-broken", title: "Broken Epic Offer" }]
            }
          }
        }
      }
    };
  });

  await assert.rejects(() => context.fetchDeals({ currency: "USD" }), /oferte valide/);
});

test("deals source keeps fallback end date when Epic sends malformed promo date", async () => {
  const context = makeDealsContext(async (_method, url) => {
    if (String(url).includes("featuredcategories")) return { data: { specials: { items: [] } } };
    return {
      data: {
        data: {
          Catalog: {
            searchStore: {
              elements: [{
                id: "epic-good",
                title: "Epic Game",
                urlSlug: "epic-game",
                keyImages: [{ type: "OfferImageWide", url: "https://cdn.example/image.jpg" }],
                price: { totalPrice: { originalPrice: 1000, discountPrice: 500 } },
                promotions: {
                  promotionalOffers: [{
                    promotionalOffers: [{ endDate: "not-a-date" }]
                  }]
                }
              }]
            }
          }
        }
      }
    };
  });

  const deals = await context.fetchDeals({ currency: "USD" });
  assert.equal(deals.length, 1);
  assert.equal(deals[0].endDateStr, "Nespecificat");
});

test("steam source tolerates storesearch JSON without items array", async () => {
  const context = {
    logger() {},
    getCurrencyConfig: () => ({ cc: "US", symbol: "$", placement: "prefix" as const }),
    safeCheerioLoad: (html: unknown) => cheerio.load(String(html || "")),
    httpReq: async () => ({ data: { unexpected: true } })
  };
  const runtime = attachSteam.createSteamSource(context);

  assert.equal(await runtime.findSteamGame([], "Counter-Strike 2", "USD"), null);
});

test("sources/updates: fetchListingBasedUpdate arunca plain Error (nu SchemaDriftError) cand articolele esueaza transient", async () => {
  const listingUrl = "https://example.com/news";
  const context = {
    httpReq: async (_method: string, url: string) => {
      if (url === listingUrl) {
        return { data: '<html><body><a href="/news/patch-1">Patch Notes Update</a></body></html>' };
      }
      throw new Error("transient network blip");
    },
    safeCheerioLoad: (html: unknown) => cheerio.load(String(html || "")),
    cleanText,
    normalizeUpdate,
    logger: () => undefined,
    SchemaDriftError: TestSchemaDriftError,
    runConcurrent,
    FETCH_CONCURRENCY_LISTING: 2
  };
  const runtime = createListingUpdates(context);

  await assert.rejects(
    () => runtime.fetchListingBasedUpdate({
      key: "vendor",
      name: "Vendor",
      listingUrl,
      baseUrl: "https://example.com",
      articleHrefRegex: "/news/"
    }),
    (err: unknown) => err instanceof Error
      && !(err instanceof TestSchemaDriftError)
      && /Niciun articol/.test(err.message)
  );
});
