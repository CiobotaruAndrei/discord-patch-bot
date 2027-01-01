import test from "node:test";
import assert from "node:assert/strict";
import { unobservedSource } from "./unobservedSource.js";
import { createEpicDeals } from "../../sources/deals/epicDeals.js";
import { createSteamDeals } from "../../sources/deals/steamDeals.js";

test("fetchEpicSpecials omite ofertele fara pret, fara id sau fara titlu", async () => {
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
                  title: "Oferta fara id",
                  price: { totalPrice: { originalPrice: 1999, discountPrice: 999 } }
                },
                {
                  id: "fara-titlu",
                  title: null,
                  price: { totalPrice: { originalPrice: 1999, discountPrice: 999 } }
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
    observeSource: unobservedSource,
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
