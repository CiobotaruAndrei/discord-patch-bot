import test from "node:test";
import assert from "node:assert/strict";

import { decodeEpicGraphqlResponse, decodeSteamFeaturedCategories } from "../../sources/responseDecoders.js";
import { buildEndingDealsEmbed } from "../../features/command-handlers/dealsEmbeds.js";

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
    5
  );
  const titles = (embed.fields ?? []).map(field => field.name);
  assert.deepEqual(titles, ["1. Sooner Deal", "2. Middle Deal", "3. Later Deal"]);
});
