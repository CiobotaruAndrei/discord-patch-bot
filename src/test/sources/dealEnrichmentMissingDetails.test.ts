import test from "node:test";
import assert from "node:assert/strict";

import { getCurrencyConfig } from "../../shared/domain.js";
import { createDealEnrichment } from "../../sources/deals/dealEnrichment.js";

function enrichment() {
  const requested: string[] = [];
  const { enrichDealData } = createDealEnrichment({
    httpReq: async (_method, url) => {
      requested.push(url);
      const appId = /appids=(\d+)/.exec(url)?.[1];
      return { data: appId ? { [appId]: { success: true, data: { platforms: { windows: appId === "10", linux: appId === "20" } } } } : "<html></html>" };
    },
    logger: () => undefined,
    getCurrencyConfig,
    withInflightTimeout: work => work,
    extractOfferEndFromHtml: () => null,
    ENRICHED_DEAL_CACHE_TTL_MS: 60_000,
    ENRICHED_DEAL_CACHE_MAX_SIZE: 10
  });
  return { enrichDealData, requested };
}

test("doua oferte fara id nu isi imprumuta detaliile una alteia", async () => {
  const { enrichDealData } = enrichment();
  const first = await enrichDealData({ store: "Steam", title: "Primul", steamAppID: "10", link: "https://store.steampowered.com/app/10" }, "USD");
  const second = await enrichDealData({ store: "Steam", title: "Al doilea", steamAppID: "20", link: "https://store.steampowered.com/app/20" }, "USD");
  assert.deepEqual([first.extraDetails, second.extraDetails], ["Win", "Lin"]);
});

test("o oferta Steam fara link foloseste pagina jocului, nu o adresa inventata", async () => {
  const { enrichDealData, requested } = enrichment();
  await enrichDealData({ id: "steam_10", store: "Steam", title: "Primul", steamAppID: "10" }, "USD");
  assert.ok(requested.some(url => url.startsWith("https://store.steampowered.com/app/10")));
  assert.ok(requested.every(url => !url.includes("undefined")));
});
