import test from "node:test";
import assert from "node:assert/strict";

import { decodeEpicGraphqlResponse, decodeSteamFeaturedCategories } from "../../sources/responseDecoders.js";
import { createEpicDeals } from "../../sources/deals/epicDeals.js";
import { createSteamDeals } from "../../sources/deals/steamDeals.js";
import { buildEndingDealsEmbed } from "../../features/game-info/commands/dealsEmbeds.js";

test("decodeEpicGraphqlResponse accepta campuri null fara sa arunce toata lista de oferte", () => {
  const decoded = decodeEpicGraphqlResponse({
    data: {
      Catalog: {
        searchStore: {
          elements: [
            {
              id: "g1",
              title: "Game One",
              urlSlug: null,
              keyImages: null,
              price: { totalPrice: { discountPrice: 0, originalPrice: 1999 } },
              promotions: null
            },
            {
              id: "g2",
              title: "Game Two",
              urlSlug: "game-two",
              promotions: { promotionalOffers: [{ promotionalOffers: [{ endDate: null }] }] }
            }
          ]
        }
      }
    }
  });
  const elements = decoded.data?.Catalog?.searchStore?.elements ?? [];
  assert.equal(elements.length, 2);
  assert.equal(elements[0]?.title, "Game One");
  assert.equal(elements[1]?.urlSlug, "game-two");
});

test("decodeSteamFeaturedCategories accepta preturi null fara sa invalideze lista", () => {
  const decoded = decodeSteamFeaturedCategories({
    specials: {
      items: [{ id: 730, name: "CS2", original_price: null, final_price: null, discount_percent: null, header_image: null }]
    }
  });
  assert.equal(decoded.specials?.items?.length, 1);
});

test("buildEndingDealsEmbed sorteaza ofertele dupa endsAt si dupa endDateStr DD.MM.YYYY", async () => {
  const embed = await buildEndingDealsEmbed(
    {
      enrichDealData: async deal => deal,
      formatPrice: value => `${value} EUR`
    },
    [
      { id: "late", title: "Later Deal", salePrice: "10", normalPrice: "20", savings: 50, store: "Steam", link: "https://example.com/1", endDateStr: "20.06.2026" },
      { id: "soon", title: "Sooner Deal", salePrice: "5", normalPrice: "20", savings: 75, store: "Epic Games", link: "https://example.com/2", endDateStr: "05.05.2026", endsAt: "2026-05-05T15:00:00.000Z" },
      { id: "mid", title: "Middle Deal", salePrice: "8", normalPrice: "20", savings: 60, store: "Steam", link: "https://example.com/3", endDateStr: "12.05.2026" }
    ],
    "EUR",
    5,
    Date.parse("2026-04-01T00:00:00.000Z")
  );
  const titles = (embed.fields ?? []).map(field => field.name);
  assert.deepEqual(titles, ["1. Sooner Deal", "2. Middle Deal", "3. Later Deal"]);
});

test("fetchEpicSpecials omite ofertele cu pret null fara sa le transforme in gratuite", async () => {
  const { fetchEpicSpecials } = createEpicDeals({
    EPIC_SPECIALS_LIMIT: 10,
    logger: () => {},
    httpReq: async () => ({
      data: {
        data: {
          Catalog: {
            searchStore: {
              elements: [
                {
                  id: "null-discount",
                  title: "Unknown Discount",
                  urlSlug: "unknown-discount",
                  price: { totalPrice: { originalPrice: 2999, discountPrice: null } }
                },
                {
                  id: "null-original",
                  title: "Unknown Original",
                  urlSlug: "unknown-original",
                  price: { totalPrice: { originalPrice: null, discountPrice: 999 } }
                },
                {
                  id: "valid-free",
                  title: "Legit Free Game",
                  urlSlug: "legit-free",
                  price: { totalPrice: { originalPrice: 1999, discountPrice: 0 } }
                }
              ]
            }
          }
        }
      }
    })
  });

  const deals = await fetchEpicSpecials("US", "USD");
  assert.equal(deals.length, 1);
  assert.equal(deals[0]?.id, "epic_valid-free");
  assert.equal(deals[0]?.salePrice, "0.00");
  assert.equal(deals[0]?.savings, 100);
});

test("fetchSteamSpecials omite ofertele cu final_price sau original_price null", async () => {
  let reviewCalls = 0;
  const { fetchSteamSpecials } = createSteamDeals({
    STEAM_SPECIALS_LIMIT: 10,
    STEAM_REVIEW_BATCH_SIZE: 5,
    STEAM_REVIEW_BATCH_DELAY_MS: 0,
    logger: () => {},
    httpReq: async (_method, url) => {
      if (url.includes("featuredcategories")) {
        return {
          data: {
            specials: {
              items: [
                { id: 100, name: "Missing Final", original_price: 2999, final_price: null, discount_percent: null },
                { id: 101, name: "Missing Original", original_price: null, final_price: 999, discount_percent: 50 },
                { id: 102, name: "Valid Deal", original_price: 2000, final_price: 500, discount_percent: 75 }
              ]
            }
          }
        };
      }
      reviewCalls += 1;
      return { data: { query_summary: { total_reviews: 100, total_positive: 90 } } };
    }
  });

  const deals = await fetchSteamSpecials("US", "USD");
  assert.equal(deals.length, 1);
  assert.equal(deals[0]?.id, "steam_102");
  assert.equal(deals[0]?.salePrice, "5.00");
  assert.equal(reviewCalls, 1);
});

test("fetchEpicSpecials logheaza explicit WARN cand raspunsul GraphQL esueaza decodarea", async () => {
  const warnings: Array<{ level: string; context: string; message: string }> = [];
  const { fetchEpicSpecials } = createEpicDeals({
    EPIC_SPECIALS_LIMIT: 10,
    logger: (level, context, message) => { warnings.push({ level, context, message }); },
    httpReq: async () => ({ data: { data: { Catalog: { searchStore: { elements: "not-an-array" } } } } })
  });
  const deals = await fetchEpicSpecials("US", "USD");
  assert.deepEqual(deals, []);
  assert.ok(warnings.some(w => w.level === "WARN" && w.context === "DEALS_FETCH" && /invalid la decodare/i.test(w.message)));
});
