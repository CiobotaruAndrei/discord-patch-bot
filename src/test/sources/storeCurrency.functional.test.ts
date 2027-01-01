import test from "node:test";
import assert from "node:assert/strict";
import { unobservedSource } from "./unobservedSource.js";
import attachDeals from "../../sources/deals/index.js";
import { convertAmount, createExchangeRates, parseEuroRates } from "../../sources/exchangeRates.js";
import { decodePendingDiscountSnapshot } from "../../sources/fetchSnapshotDecoding.js";
import { comparableDealPrice, dealPriceText } from "../../domain/deals/comparablePrice.js";
import { dealPassesFilters } from "../../domain/deals/filtersCore.js";
import { buildBestDealsEmbed } from "../../features/game-info/commands/dealsEmbeds.js";
import { formatPrice } from "../../shared/domain.js";
import { makeDealInfo } from "../typedTestBuilders.js";
import { itemAt } from "../itemAt.js";

const ECB_XML = "<Cube time='2026-12-22'><Cube currency='USD' rate='1.0690'/><Cube currency='RON' rate='5.3490'/></Cube>";
const HOUR_MS = 60 * 60_000;

function createSource(responses: Record<string, unknown>) {
  const urls: string[] = [];
  const api = attachDeals.createDeals({
    logger: () => undefined,
    getCurrencyConfig: () => ({ cc: "RO", symbol: " lei", placement: "suffix" }),
    httpReq: async (_method, url) => {
      urls.push(url);
      const key = Object.keys(responses).find(part => url.includes(part));
      if (!key) throw new Error("403");
      return { data: responses[key] };
    },
    withInflightTimeout: promise => promise,
    extractOfferEndFromHtml: () => null,
    observeSource: unobservedSource,
    STEAM_REVIEW_BATCH_SIZE: 5,
    STEAM_REVIEW_BATCH_DELAY_MS: 0,
    ENRICHED_DEAL_CACHE_TTL_MS: 60_000,
    ENRICHED_DEAL_CACHE_MAX_SIZE: 50,
    STEAM_SPECIALS_LIMIT: 10,
    EPIC_SPECIALS_LIMIT: 10,
    GOG_SPECIALS_LIMIT: 10,
    MAX_DEALS: 10
  });
  return { api, urls };
}

const FEATURED = { specials: { items: [{ id: 1245620, name: "ELDEN RING", original_price: 5999, final_price: 3899, discount_percent: 35, currency: "EUR" }] } };

test("cursurile BCE convertesc intre monede si respinge raspunsurile fara cursuri", () => {
  const rates = parseEuroRates(ECB_XML);
  assert.ok(rates);
  assert.equal(convertAmount(rates, 38.99, "EUR", "RON"), 208.56);
  assert.equal(convertAmount(rates, 208.56, "RON", "USD"), 41.68);
  assert.equal(convertAmount(rates, 10, "XYZ", "RON"), null);
  assert.equal(parseEuroRates("<html>indisponibil</html>"), null);
});

test("cursurile se reincarca dupa 12 ore, iar un esec pastreaza ultimul curs cel mult 7 zile", async () => {
  let clock = 0;
  let requests = 0;
  let healthy = true;
  const exchange = createExchangeRates({
    observeSource: unobservedSource,
    httpReq: async () => {
      requests++;
      if (!healthy) throw new Error("BCE indisponibil");
      return { data: ECB_XML };
    },
    logger: () => undefined,
    now: () => clock
  });
  await Promise.all([exchange.loadRates(), exchange.loadRates()]);
  assert.equal(requests, 1);
  healthy = false;
  clock = 13 * HOUR_MS;
  assert.equal((await exchange.loadRates())?.get("RON"), 5.349);
  assert.equal((await exchange.loadRates())?.get("RON"), 5.349);
  assert.equal(requests, 2, "dupa un esec nu mai cere la fiecare apel");
  clock = 8 * 24 * HOUR_MS;
  assert.equal(await exchange.loadRates(), null);
});

test("pretul Steam in EUR nu mai este prezentat drept lei pentru serverele cu RON", async () => {
  const { api } = createSource({ featuredcategories: FEATURED, "eurofxref-daily": ECB_XML });
  const deal = itemAt(await api.fetchDeals({ currency: "RON" }), 0);
  assert.equal(deal.currency, "EUR");
  assert.deepEqual(deal.convertedPrice, { amount: 208.56, currency: "RON" });
  assert.equal(dealPriceText(deal, "RON", formatPrice), "€38.99 (aprox. 208.56 lei)");
  assert.deepEqual(decodePendingDiscountSnapshot(deal)?.convertedPrice, deal.convertedPrice);
});

test("bugetul si pretul maxim compara suma convertita, nu cifra din alta moneda", async () => {
  const { api } = createSource({ featuredcategories: FEATURED, "eurofxref-daily": ECB_XML });
  const deals = await api.fetchDeals({ currency: "RON" });
  assert.match(JSON.stringify(buildBestDealsEmbed(deals, 100, "RON", 5, formatPrice)), /Nu am gasit reduceri/);
  assert.match(JSON.stringify(buildBestDealsEmbed(deals, 250, "RON", 5, formatPrice)), /ELDEN RING/);
  const guild = { _id: "g1", currency: "RON", minDiscountPercent: 0 };
  assert.equal(dealPassesFilters(deals[0], { ...guild, maxAbsolutePrice: 100 }), false);
  assert.equal(dealPassesFilters(deals[0], { ...guild, maxAbsolutePrice: 250 }), true);
});

test("fara curs valutar nu se compara preturi din monede diferite", async () => {
  const { api } = createSource({ featuredcategories: FEATURED });
  const deal = itemAt(await api.fetchDeals({ currency: "RON" }), 0);
  assert.equal(comparableDealPrice(deal, "RON"), null);
  assert.equal(dealPriceText(deal, "RON", formatPrice), "€38.99");
  const guild = { _id: "g1", currency: "RON", minDiscountPercent: 0 };
  assert.equal(dealPassesFilters(deal, { ...guild, maxAbsolutePrice: 100 }), false);
  assert.equal(dealPassesFilters(deal, { ...guild, maxAbsolutePrice: 0 }), true);
  assert.equal(comparableDealPrice(makeDealInfo({ salePrice: "0.00", currency: "EUR" }), "RON"), 0);
});

test("preturile pentru alerte se cer intr-o singura cerere si ignora jocurile gratuite sau inexistente", async () => {
  const { api, urls } = createSource({
    appdetails: {
      1245620: { success: true, data: { price_overview: { currency: "EUR", initial: 5999, final: 3899, discount_percent: 35 } } },
      730: { success: true, data: [] },
      999999999: { success: false }
    },
    "eurofxref-daily": ECB_XML
  });
  const deals = await api.fetchSteamAppPrices(["1245620", "730", "999999999", "1245620", "nu-e-id"], "RON");
  assert.deepEqual(deals.map(deal => [deal.steamAppID, deal.salePrice, deal.currency, deal.convertedPrice?.amount]), [["1245620", "38.99", "EUR", 208.56]]);
  const priceUrls = urls.filter(url => url.includes("appdetails"));
  assert.equal(priceUrls.length, 1);
  assert.equal(new URL(itemAt(priceUrls, 0)).searchParams.get("appids"), "1245620,730,999999999");
});

test("cand API-ul GraphQL Epic e blocat, jocurile gratuite vin din lista publica de promotii", async () => {
  const active = [{ promotionalOffers: [{ startDate: new Date(Date.now() - HOUR_MS).toISOString(), endDate: new Date(Date.now() + HOUR_MS).toISOString() }] }];
  const upcoming = [{ promotionalOffers: [{ startDate: new Date(Date.now() + HOUR_MS).toISOString(), endDate: new Date(Date.now() + 2 * HOUR_MS).toISOString() }] }];
  const element = (id: string, discountPrice: number, promotionalOffers: unknown, productSlug: string) => ({
    id, title: `Joc ${id}`, productSlug, price: { totalPrice: { discountPrice, originalPrice: 9900, currencyCode: "RON" } }, promotions: { promotionalOffers }
  });
  const { api } = createSource({
    freeGamesPromotions: { data: { Catalog: { searchStore: { elements: [
      element("activ", 0, active, "dungeon-clawler-e9f16f"),
      element("viitor", 0, upcoming, "viitor"),
      element("platit", 500, active, "platit"),
      { id: "stricat" }
    ] } } } }
  });
  const deals = await api.fetchDeals({ currency: "RON" });
  assert.deepEqual(deals.map(deal => [deal.id, deal.salePrice, deal.normalPrice, deal.currency, deal.link]), [
    ["epic_activ", "0.00", "99.00", "RON", "https://store.epicgames.com/en-US/p/dungeon-clawler-e9f16f"]
  ]);
  assert.equal(itemAt(deals, 0).partialStoreFeed, true, "lista de rezerva nu tine loc de raspuns complet Epic");
  assert.equal(decodePendingDiscountSnapshot(deals[0])?.partialStoreFeed, true, "marcajul ramane si dupa salvarea in snapshot");
});

test("pachetele Steam primesc linkul lor, iar o intrare stricata nu ascunde restul ofertelor", async () => {
  const special = (id: number, type: number) => ({ id, type, name: `Oferta ${id}`, original_price: 5000 + id, final_price: 1000 + id, discount_percent: 80, currency: "USD" });
  const { api, urls } = createSource({ featuredcategories: { specials: { items: [special(10, 0), special(20, 1), special(30, 2), { id: 40, name: { en: "stricat" } }] } } });
  const deals = await api.fetchDeals({ currency: "USD" });
  assert.deepEqual(deals.map(deal => [deal.id, deal.steamAppID, deal.link]).sort(), [
    ["steam_10", 10, "https://store.steampowered.com/app/10"],
    ["steam_bundle_30", null, "https://store.steampowered.com/bundle/30"],
    ["steam_sub_20", null, "https://store.steampowered.com/sub/20"]
  ]);
  assert.equal(urls.filter(url => url.includes("GetAppReviews")).length, 1, "recenziile se cer doar pentru jocuri");
});

test("o oferta Epic stricata nu ascunde restul listei Epic", async () => {
  const offer = (id: string, discountPrice: unknown) => ({ id, title: `Joc ${id}`, urlSlug: id, price: { totalPrice: { discountPrice, originalPrice: 4000, currencyCode: "USD" } } });
  const { api } = createSource({ graphql: { data: { Catalog: { searchStore: { elements: [offer("bun", 1000), offer("stricat", "zece")] } } } } });
  assert.deepEqual((await api.fetchDeals({ currency: "USD" })).map(deal => deal.id), ["epic_bun"]);
});
