import test from "node:test";
import assert from "node:assert/strict";

import { createGogDeals } from "../../sources/deals/gogDeals.js";
import { dedupeAndRankDeals } from "../../sources/deals/dealHelpers.js";
import { makeDealInfo } from "../typedTestBuilders.js";
import { itemAt } from "../itemAt.js";

function product(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "1584823040", slug: "divinity_original_sin_2", title: "Divinity: Original Sin 2", coverHorizontal: "https://images.gog-statics.com/a.png",
    price: { final: "44,69 lei", finalMoney: { amount: "44.69", currency: "RON" }, baseMoney: { amount: "178.85", currency: "RON" } },
    reviewsRating: 45, reviewsCount: 3948, ...overrides
  };
}

function source(data: unknown) {
  const urls: URL[] = [];
  const logs: string[] = [];
  const { fetchGogSpecials } = createGogDeals({
    httpReq: async (_method, url) => {
      urls.push(new URL(url));
      if (data instanceof Error) throw data;
      return { data };
    },
    logger: (_level, _context, message) => { logs.push(message); },
    GOG_SPECIALS_LIMIT: 20
  });
  return { urls, logs, fetch: () => fetchGogSpecials("RO", "RON") };
}

test("ofertele GOG vin in valuta ceruta, cu reducerea si pagina produsului", async () => {
  const gog = source({ products: [product()] });
  const deal = itemAt(await gog.fetch(), 0);
  assert.equal(itemAt(gog.urls, 0).searchParams.get("currencyCode"), "RON");
  assert.equal(itemAt(gog.urls, 0).searchParams.get("countryCode"), "RO");
  assert.deepEqual(
    [deal.id, deal.store, deal.salePrice, deal.normalPrice, deal.savings, deal.currency, deal.qualityScore, deal.link],
    ["gog_1584823040", "GOG", "44.69", "178.85", 75, "RON", 90, "https://www.gog.com/en/game/divinity_original_sin_2"]
  );
});

test("produsele GOG fara pret sau fara reducere reala sunt sarite", async () => {
  const same = { finalMoney: { amount: "10.00", currency: "RON" }, baseMoney: { amount: "10.00", currency: "RON" } };
  const gog = source({ products: [product({ price: null }), product({ price: same }), product({ id: "2" })] });
  assert.deepEqual((await gog.fetch()).map(deal => deal.id), ["gog_2"]);
});

test("un GOG cazut sau cu alta forma a raspunsului nu opreste celelalte magazine", async () => {
  for (const answer of [new Error("503"), { mesaj: "alt format" }, { products: [{ alt: "format" }] }]) {
    const gog = source(answer);
    assert.deepEqual(await gog.fetch(), []);
    assert.equal(gog.logs.length, 1);
  }
});

test("acelasi joc redus in doua magazine ramane in lista pentru fiecare", () => {
  const deals = [
    makeDealInfo({ id: "steam_1", title: "Portal", store: "Steam", popularityScore: 90 }),
    makeDealInfo({ id: "gog_1", title: "Portal", store: "GOG", popularityScore: 120 }),
    makeDealInfo({ id: "steam_2", title: "Portal", store: "Steam", popularityScore: 10 }),
    makeDealInfo({ id: "steam_3", title: "Celeste", store: "Steam", popularityScore: 100 })
  ];
  assert.deepEqual(dedupeAndRankDeals(deals, 0).map(deal => deal.id), ["gog_1", "steam_3", "steam_1"], "un server filtrat pe Steam nu pierde jocul");
  assert.deepEqual(dedupeAndRankDeals(deals, 2).map(deal => deal.id), ["gog_1", "steam_3"]);
});

test("dintre ofertele aceluiasi joc ramane cea mai populara, iar un titlu fara litere se deosebeste dupa id", () => {
  const offer = (id: string, title: string, popularityScore: number) => ({ id, title, popularityScore, store: "Steam" });
  const ids = (deals: ReturnType<typeof offer>[], max = 0) => dedupeAndRankDeals(deals, max).map(deal => deal.id);
  const deals = [offer("a", "Hades", 30), offer("b", "Celeste", 80), offer("c", "Hades\u2122", 90), offer("d", "Stardew Valley", 50)];
  assert.deepEqual(ids(deals), ["c", "b", "d"]);
  assert.deepEqual(ids(deals, 2), ["c", "b"]);
  assert.deepEqual(ids([offer("x", "!!!", 10), offer("y", "@@@", 20)]), ["y", "x"]);
  assert.deepEqual(ids([offer("prima", "Hades", 50), offer("a doua", "Hades", 50)]), ["prima"]);
  assert.deepEqual(ids([]), []);
});
