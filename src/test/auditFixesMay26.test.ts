import { findGameKeys } from "../native/fuzzy.js";
import test from "node:test";
import assert from "node:assert/strict";

import { decodePendingDiscountSnapshot } from "../sources/fetchSnapshotDecoding.js";
import * as cheerio from "cheerio";
import type { ValidatedDealInfo } from "../sources/sourceTypes.js";

type UpdatesRuntime = {
  fetchListingBasedUpdate: (game: Record<string, unknown>) => Promise<unknown>;
};

import attachUpdates from "../sources/updates/index.js";
import type { UpdatesDeps as UpdatesBuildContext } from "../sources/updates/updatesContracts.js";
function asUpdatesContext(context: Record<string, unknown>): UpdatesBuildContext {
  return context as Record<string, unknown> & UpdatesBuildContext;
}

class TestSchemaDriftError extends Error {
  source?: string;

  constructor(message: string, source?: string) {
    super(message);
    this.source = source;
  }
}

function normalizeUpdate(data: Record<string, unknown>) {
  return {
    id: String(data.id || "id"),
    title: String(data.title || "title"),
    link: String(data.link || ""),
    excerpt: String(data.excerpt || ""),
    fullText: String(data.fullText || ""),
    image: data.image || null,
    thumbnail: data.thumbnail || null,
    timestamp: String(data.timestamp || "")
  };
}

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
    cleanText: (value: unknown) => String(value || "").trim(),
    normalizeUpdate,
    logger: () => undefined,
    SchemaDriftError: TestSchemaDriftError,
    runConcurrent: async (items: unknown[], _concurrency: number, fn: (item: unknown, index: number) => Promise<void>, opts?: { errorLogger?: (item: unknown, err: unknown) => void }) => {
      for (let i = 0; i < items.length; i++) {
        try { await fn(items[i], i); } catch (err) { opts?.errorLogger?.(items[i], err); }
      }
      return { processed: items.length, errors: [] };
    },
  };
  Object.assign(context, attachUpdates.createUpdates(asUpdatesContext(context)));
  const runtime = context as typeof context & UpdatesRuntime;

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

test("native/fuzzy: findGameKeys cu input mixed-emoji nu crash", () => {
  const games = [
    { key: "cs2", name: "Counter-Strike 2", aliases: ["cs"] },
    { key: "fortnite", name: "Fortnite", aliases: [] }
  ];
  const result = findGameKeys("\u{1F600}cs2", games, 50);
  assert.ok(result, "trebuie sa returneze un obiect (gameKey/suggestionKey)");
});

test("native/fuzzy: findGameKeys trunchiaza input multi-codepoint (emoji) determinist", () => {
  const games = [{ key: "cs2", name: "Counter-Strike 2", aliases: ["cs"] }];
  const longEmoji = "\u{1F600}".repeat(40) + "cs2";
  const first = findGameKeys(longEmoji, games, 10);
  const second = findGameKeys(longEmoji, games, 10);
  assert.deepEqual(first, second, "acelasi input → acelasi rezultat (codepoint-safe, fara crash)");
});

test("decodePendingDiscountSnapshot: accepta savings ca numar finit", () => {
  const base = { title: "Game", store: "Steam", link: "https://x", salePrice: "10", normalPrice: "20" };

  assert.notEqual(decodePendingDiscountSnapshot({ ...base, savings: 50 }), null);

  assert.notEqual(decodePendingDiscountSnapshot({ ...base, savings: "33" }), null,
    "string numeric-coercible nu mai trebuie respins");
  assert.notEqual(decodePendingDiscountSnapshot({ ...base, savings: "0" }), null);

  assert.equal(decodePendingDiscountSnapshot({ ...base, savings: NaN }), null);
  assert.equal(decodePendingDiscountSnapshot({ ...base, savings: "abc" }), null);
  assert.equal(decodePendingDiscountSnapshot({ ...base, savings: undefined }), null);
  assert.equal(decodePendingDiscountSnapshot({ ...base, savings: null }), null);
});

test("decodePendingDiscountSnapshot: narrow-uie la deal validat cu savings numeric sau string", () => {
  const candidate: unknown = { title: "Game", store: "Steam", link: "https://x", salePrice: "10", normalPrice: "20", savings: "33" };
  const validated: ValidatedDealInfo | null = decodePendingDiscountSnapshot(candidate);
  if (!validated) throw new Error("snapshot invalid in fixture");
  assert.equal(validated.savings, "33");
  assert.equal(Number(validated.savings), 33);
});

test("decodePendingDiscountSnapshot: pastreaza restul validarilor stricte", () => {
  const base = { title: "Game", store: "Steam", link: "https://x", salePrice: "10", normalPrice: "20", savings: 50 };

  assert.equal(decodePendingDiscountSnapshot({ ...base, title: undefined }), null);
  assert.equal(decodePendingDiscountSnapshot({ ...base, title: "" }), null);
  assert.equal(decodePendingDiscountSnapshot({ ...base, store: undefined }), null);
  assert.equal(decodePendingDiscountSnapshot({ ...base, link: undefined }), null);

  assert.equal(decodePendingDiscountSnapshot({ ...base, salePrice: {} }), null);
  assert.equal(decodePendingDiscountSnapshot({ ...base, normalPrice: [] }), null);

  assert.equal(decodePendingDiscountSnapshot(null), null);
  assert.equal(decodePendingDiscountSnapshot(undefined), null);
  assert.equal(decodePendingDiscountSnapshot("not an object"), null);
});
