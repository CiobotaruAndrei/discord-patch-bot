import attachDeals from "../../sources/deals/index.js";
import { valueAt } from "../recordedValuePath.js";
import { listOf, textOf } from "../../shared/unknownValues.js";
import attachUpdates from "../../sources/updates/index.js";
import { moduleContext } from "../moduleContextStub.js";
import test from "node:test";
import assert from "node:assert/strict";
import { decodeUpdateFetchSnapshot } from "../../sources/fetchSnapshotDecoding.js";

import fs from "fs";
import path from "path";
import Parser from "rss-parser";
import * as cheerio from "cheerio";
import { createContentNormalization } from "../../infra/http/contentNormalization.js";
import { describeValue, textFrom } from "../../shared/plainValues.js";
import { requiredNumber, requiredText } from "../requiredValues.js";


const fixturesDir = path.join(process.cwd(), "test", "fixtures");

function fixtureText(name: string): string {
  return fs.readFileSync(path.join(fixturesDir, name), "utf8");
}

function fixtureJson(name: string): unknown {
  return JSON.parse(fixtureText(name));
}

function normalizeUpdate(data: Record<string, unknown>): Record<string, unknown> {
  return {
    id: requiredText(data.id),
    title: textFrom(data.title),
    link: textFrom(data.link),
    excerpt: textFrom(data.excerpt),
    fullText: textFrom(data.fullText),
    image: data.image || null,
    thumbnail: data.thumbnail || null,
    timestamp: textFrom(data.timestamp)
  };
}

function makeUpdatesDeps(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    logger: () => undefined,
    crypto: { createHash: () => ({ update: () => ({ digest: () => "deadbeefcafe" }) }) },
    withInflightTimeout: <T>(promise: Promise<T>) => promise,
    runConcurrent: async (items: unknown[], _c: number, fn: (item: unknown, index: number) => Promise<void>) => {
      for (let i = 0; i < items.length; i++) await fn(items[i], i);
      return { errors: [] };
    },
    FETCH_CONCURRENCY: 10,
    FETCH_CONCURRENCY_STEAM: 4,
    FETCH_CONCURRENCY_EPIC: 2,
    FETCH_CONCURRENCY_LISTING: 8,
    FETCH_CONCURRENCY_DRIVER: 2,
    conditionalGet: async <T>(_url: string, parse: (raw: unknown) => T | Promise<T>) => parse({}),
    normalizeUpdate,
    cleanText: (text: unknown) => requiredText(text == null ? "" : text).replace(/\s+/g, " ").trim(),
    rssParser: new Parser(),
    stableUpdateId: (title: unknown, link: unknown) => `stable:${requiredText(title)}:${requiredText(link)}`,
    ...overrides
  };
}

test("fixture Steam ISteamNews real: fetchSteamUpdate extrage gid-ul si titlul primului patch note", async () => {
  const fixture = fixtureJson("steamNews.cs2.json");
  const deps = makeUpdatesDeps({
    conditionalGet: async <T>(_url: string, parse: (raw: unknown) => T | Promise<T>) => parse(fixture)
  });
  const api = attachUpdates.createUpdates(moduleContext<Parameters<typeof attachUpdates.createUpdates>[0]>(deps));
  const fetchSteamUpdate = api.fetchSteamUpdate;
  const update = await fetchSteamUpdate({ key: "cs2", name: "CS2", appId: "730" });
  const fixtureGids = listOf(valueAt(fixture, "appnews", "newsitems")).map(item => valueAt(item, "gid"));
  assert.ok(fixtureGids.includes(String(update.id)), `id-ul (${update.id}) provine dintr-un newsitem real din fixture`);
  assert.ok(String(update.title).length > 0, "titlul nu e gol");
  assert.match(String(update.link), /^https?:\/\//, "link-ul e URL absolut din raspunsul real");
});

test("fixture Minecraft piston-meta real: fetchMinecraftUpdate citeste latest.release", async () => {
  const fixture = fixtureJson("minecraftManifest.json");
  const deps = makeUpdatesDeps({
    conditionalGet: async <T>(_url: string, parse: (raw: unknown) => T | Promise<T>) => parse(fixture)
  });
  const api = attachUpdates.createUpdates(moduleContext<Parameters<typeof attachUpdates.createUpdates>[0]>(deps));
  const update = await api.fetchMinecraftUpdate();
  const release = textOf(valueAt(fixture, "latest", "release"));
  assert.equal(update.id, release);
  assert.equal(update.title, `Minecraft ${release}`);
});

test("fixture Roblox client-version real: fetchRobloxUpdate citeste clientVersionUpload", async () => {
  const fixture = fixtureJson("robloxClientVersion.json");
  const deps = makeUpdatesDeps({
    conditionalGet: async <T>(_url: string, parse: (raw: unknown) => T | Promise<T>) => parse(fixture)
  });
  const api = attachUpdates.createUpdates(moduleContext<Parameters<typeof attachUpdates.createUpdates>[0]>(deps));
  const update = await api.fetchRobloxUpdate();
  assert.equal(update.id, valueAt(fixture, "clientVersionUpload"));
  const version = textOf(valueAt(fixture, "version"));
  assert.equal(update.title, `Roblox ${version}`);
  assert.equal(update.link, `https://create.roblox.com/docs/release-notes/release-notes-${describeValue(version.split(".")[1])}`);
});

test("fixture Google News RSS real (NVIDIA): fetchNvidiaUpdate parseaza feed-ul cu rss-parser real", async () => {
  const xml = fixtureText("googleNewsNvidia.rss.xml");
  const deps = makeUpdatesDeps({
    conditionalGet: async <T>(_url: string, parse: (raw: unknown) => T | Promise<T>) => parse(xml)
  });
  const api = attachUpdates.createUpdates(moduleContext<Parameters<typeof attachUpdates.createUpdates>[0]>(deps));
  const fetchNvidiaUpdate = api.fetchNvidiaUpdate;
  const update = await fetchNvidiaUpdate({ key: "nvidia", name: "NVIDIA" });
  assert.equal(update.title, "GeForce Game Ready Driver 621.47 | Windows 11");
  assert.equal(update.id, "621.47");
});

test("fixture AMD: RSS-ul real e sursa PRIMARA — pagina oficiala (care nu mai expune versiunea) nu e atinsa", async () => {
  const xml = fixtureText("googleNewsAmd.rss.xml");
  let proxyCalls = 0;
  const deps = makeUpdatesDeps({
    conditionalGet: async <T>(_url: string, parse: (raw: unknown) => T | Promise<T>) => parse(xml),
    fetchWithProxy: async () => { proxyCalls++; return "<html><body>pagina amd fara versiune in html static</body></html>"; }
  });
  const api = attachUpdates.createUpdates(moduleContext<Parameters<typeof attachUpdates.createUpdates>[0]>(deps));
  const fetchAmdUpdate = api.fetchAmdUpdate;
  const update = await fetchAmdUpdate({ key: "amd", name: "AMD" });
  assert.equal(update.title, "AMD Software: Adrenalin Edition 26.12.1 Driver Release Notes", "Google News pune 26.10.1 primul, dupa relevanta");
  assert.equal(update.id, "26.12.1", "acelasi id ca pagina oficiala, ca fallback-ul sa nu anunte a doua oara");
  assert.equal(proxyCalls, 0, "cu RSS-ul functional, pagina moarta nu mai e fetch-uita deloc (zero request-uri irosite pe ciclu)");
});

function intelApi(page: string | null) {
  const urls: string[] = [];
  const deps = makeUpdatesDeps({
    conditionalGet: async <T>(url: string, parse: (raw: unknown) => T | Promise<T>) => {
      urls.push(url);
      if (new URL(url).hostname !== "www.intel.com") return parse(fixtureText("googleNewsIntel.rss.xml"));
      if (page === null) throw new Error("HTTP 403");
      return parse(page);
    }
  });
  const api = attachUpdates.createUpdates(moduleContext<Parameters<typeof attachUpdates.createUpdates>[0]>(deps));
  return { api, urls };
}

test("driver Intel: pagina oficiala este sursa primara si se ia cea mai mare versiune din lista ei", async () => {
  const { api, urls } = intelApi("<html>32.0.101.8864 32.0.101.9261 32.0.101.8991</html>");
  const update = await api.fetchIntelUpdate({ key: "intelgameon", name: "Intel", url: "https://www.intel.com/x" });
  assert.equal(update.id, "101.9261");
  assert.equal(update.link, "https://www.intel.com/x");
  assert.equal(urls.length, 1);
});

test("driver Intel: anunturile sunt doar rezerva, cu acelasi id, si nu inlocuiesc driverul Pro", async () => {
  const update = await intelApi(null).api.fetchIntelUpdate({ key: "intelgameon", name: "Intel", url: "https://www.intel.com/x" });
  assert.equal(update.id, "101.9261", "varianta Beta mai noua nu este anuntata ca driver WHQL");
  await assert.rejects(() => intelApi(null).api.fetchIntelUpdate({ key: "intelpro", name: "Intel Pro", url: "https://www.intel.com/x" }), /403/);
});

test("driver Intel: linkurile din config duc la pagini diferite pentru Arc si Arc Pro", () => {
  const config = JSON.stringify(JSON.parse(fs.readFileSync(path.join(process.cwd(), "config.json"), "utf8")));
  assert.match(config, /"intelgameon"[^}]*download\/785597\//);
  assert.match(config, /"intelpro"[^}]*download\/741626\//);
});

test("driver AMD: cand RSS-ul primar pica, pagina oficiala ramane fallback (versiune din HTML)", async () => {
  const deps = makeUpdatesDeps({
    conditionalGet: async () => { throw new Error("Google News indisponibil"); },
    fetchWithProxy: async () => "<html>Descarca Adrenalin Edition 25.12.1. Citeste notele.</html>"
  });
  const api = attachUpdates.createUpdates(moduleContext<Parameters<typeof attachUpdates.createUpdates>[0]>(deps));
  const fetchAmdUpdate = api.fetchAmdUpdate;
  const update = await fetchAmdUpdate({ key: "amd", name: "AMD" });
  assert.equal(update.id, "25.12.1", "fallback-ul pe pagina extrage versiunea cu acelasi regex si acelasi id ca inainte");
});

test("driver Nvidia: un titlu fara versiune nu devine update, sursa raporteaza ca nu a gasit nimic", async () => {
  const page = "<rss version=\"2.0\"><channel><item><title>NVIDIA Game Ready news</title><link>https://www.nvidia.com/x</link></item></channel></rss>";
  const deps = makeUpdatesDeps({
    conditionalGet: async <T>(_url: string, parse: (raw: unknown) => T | Promise<T>) => parse(page)
  });
  const api = attachUpdates.createUpdates(moduleContext<Parameters<typeof attachUpdates.createUpdates>[0]>(deps));
  await assert.rejects(() => api.fetchNvidiaUpdate({ key: "nvidia", name: "NVIDIA" }), /nicio lansare de driver cu versiune in titlu/);
});

test("fixture deals reale: fetchDeals combina Steam specials + Epic GraphQL si calculeaza corect preturile", async () => {
  const featured = fixtureJson("steamFeaturedCategories.json");
  const reviews = fixtureJson("steamAppReviews.json");
  const epic = fixtureJson("epicGraphqlSearchStore.json");

  const deps = {
    logger: () => undefined,
    getCurrencyConfig: () => ({ cc: "US", symbol: "$", placement: "prefix" }),
    httpReq: async (_method: string, url: string) => {
      if (url.includes("featuredcategories")) return { data: featured };
      if (url.includes("GetAppReviews")) return { data: reviews };
      if (url.includes("store.epicgames.com/graphql")) return { data: epic };
      throw new Error(`URL neasteptat in test: ${url}`);
    },
    withInflightTimeout: <T>(promise: Promise<T>) => promise,
    extractOfferEndFromHtml: () => null,
    STEAM_REVIEW_BATCH_SIZE: 5,
    STEAM_REVIEW_BATCH_DELAY_MS: 0,
    ENRICHED_DEAL_CACHE_TTL_MS: 0,
    ENRICHED_DEAL_CACHE_MAX_SIZE: 0,
    STEAM_SPECIALS_LIMIT: 10,
    EPIC_SPECIALS_LIMIT: 10,
    GOG_SPECIALS_LIMIT: 10,
    MAX_DEALS: 50
  };
  const api = attachDeals.createDeals(moduleContext<Parameters<typeof attachDeals.createDeals>[0]>(deps));
  const deals = await api.fetchDeals({ currency: "USD" });

  const firstSpecial = valueAt(featured, "specials", "items", 0);
  const finalPrice = requiredNumber(valueAt(firstSpecial, "final_price"));
  const steamDeal = deals.find(deal => deal.id === `steam_${describeValue(valueAt(firstSpecial, "id"))}`);
  assert.ok(steamDeal, "oferta Steam din fixture-ul real e prezenta");
  assert.equal(steamDeal.savings, valueAt(firstSpecial, "discount_percent"));
  assert.equal(steamDeal.salePrice, (finalPrice / 100).toFixed(2));
  assert.equal(steamDeal.endsAt, new Date(requiredNumber(valueAt(firstSpecial, "discount_expiration")) * 1000).toISOString(), "Steam publica momentul exact al expirarii");

  const firstEpic = valueAt(epic, "data", "Catalog", "searchStore", "elements", 0);
  const epicDeal = deals.find(deal => deal.id === `epic_${describeValue(valueAt(firstEpic, "id"))}`);
  assert.ok(epicDeal, "oferta Epic din fixture-ul real e prezenta");
  const originalPrice = requiredNumber(valueAt(firstEpic, "price", "totalPrice", "originalPrice"));
  const discountPrice = requiredNumber(valueAt(firstEpic, "price", "totalPrice", "discountPrice"));
  assert.equal(epicDeal.savings, Math.max(0, Math.round(((originalPrice - discountPrice) / originalPrice) * 100)));
  assert.equal(epicDeal.salePrice, (discountPrice / 100).toFixed(2));
});

test("Fortnite: rezerva Google News alege articolul cel mai nou, nu pagina index si nu primul rezultat", async () => {
  const xml = fixtureText("googleNewsFortnite.rss.xml")
    .replace("<item>", "<item><title>Fortnite News – Get the Latest Updates - Fortnite</title><pubDate>Wed, 23 Dec 2026 08:00:00 GMT</pubDate></item><item><title>Fortnite Infinite - Fortnite</title><pubDate>Sat, 05 Dec 2026 08:00:00 GMT</pubDate></item><item>");
  const deps = makeUpdatesDeps({
    fetchWithProxy: async () => { throw new Error("404"); },
    httpReq: async () => ({ data: xml })
  });
  const api = attachUpdates.createUpdates(moduleContext<Parameters<typeof attachUpdates.createUpdates>[0]>(deps));
  const update = await api.fetchFortniteUpdate();
  assert.match(String(update.title), /^Fortnite Winterfest 2026/);

  const primary = attachUpdates.createUpdates(moduleContext<Parameters<typeof attachUpdates.createUpdates>[0]>(makeUpdatesDeps({
    normalizeUpdate: createContentNormalization({ cheerio, maxHtmlBytes: 1_000_000 }).normalizeUpdate,
    fetchWithProxy: async () => JSON.stringify({ blogList: [{ slug: "winterfest-2026", title: update.title }] })
  })));
  const official = await primary.fetchFortniteUpdate();
  assert.equal(official.id, "winterfest-2026");
  assert.deepEqual(official.aliasIds, [update.id], "sursa oficiala si rezerva recunosc acelasi articol");
  const restored = decodeUpdateFetchSnapshot({ game: { key: "fortnite", name: "Fortnite" }, latest: official, error: null });
  assert.deepEqual(restored?.latest?.aliasIds, [update.id], "legatura ramane si dupa salvarea in snapshot");
});
