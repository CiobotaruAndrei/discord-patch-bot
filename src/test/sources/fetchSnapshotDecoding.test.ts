import test from "node:test";
import assert from "node:assert/strict";

import { decodePendingDiscountSnapshot, decodeUpdateFetchSnapshot } from "../../sources/fetchSnapshotDecoding.js";

test("decodeUpdateFetchSnapshot reconstruieste rezultatul doar din campuri verificate", () => {
  const decoded = decodeUpdateFetchSnapshot({
    game: { key: "cs2", name: "Counter-Strike 2", type: "steam", appId: "730", aliases: ["CS", 7] },
    latest: { id: "u1", title: "Patch", link: "https://x", image: 3 },
    error: null,
    outcome: "ok"
  });
  assert.deepEqual(decoded, {
    game: { key: "cs2", name: "Counter-Strike 2", type: "steam", appId: "730", aliases: ["CS"] },
    latest: { id: "u1", title: "Patch", link: "https://x", excerpt: "", fullText: "", image: null, thumbnail: null, timestamp: "" },
    error: null,
    outcome: "ok"
  }, "un camp lipsa devine text gol, nu `undefined` ascuns sub tipul NormalizedUpdate");
});

test("decodeUpdateFetchSnapshot respinge forma care nu poate fi un rezultat de fetch", () => {
  assert.equal(decodeUpdateFetchSnapshot(null), null);
  assert.equal(decodeUpdateFetchSnapshot({ game: { key: "", name: "x" }, latest: null }), null, "cheia goala nu identifica un joc");
  assert.equal(decodeUpdateFetchSnapshot({ game: { key: "cs2" }, latest: null }), null, "numele lipseste");
  assert.equal(decodeUpdateFetchSnapshot({ game: { key: "cs2", name: "CS2" }, latest: { title: "fara id" } }), null);
  assert.equal(decodeUpdateFetchSnapshot({ game: { key: "cs2", name: "CS2" }, latest: "text" }), null);
});

test("decodeUpdateFetchSnapshot accepta un joc fara update si ignora un outcome necunoscut", () => {
  const decoded = decodeUpdateFetchSnapshot({ game: { key: "cs2", name: "CS2", type: "inventat" }, latest: null, error: "timeout", outcome: "altceva" });
  assert.deepEqual(decoded, { game: { key: "cs2", name: "CS2" }, latest: null, error: "timeout" });
});

test("decodePendingDiscountSnapshot pastreaza campurile optionale valide si le arunca pe cele gresite", () => {
  const endsAt = new Date("2026-12-31T00:00:00.000Z");
  const decoded = decodePendingDiscountSnapshot({
    title: "Game", store: "Steam", link: "https://x", salePrice: "10", normalPrice: 20, savings: "50",
    id: "d1", steamAppID: 730, discountPercent: 50, currency: "EUR", image: null, endsAt, enriched: true,
    popularityScore: "mare"
  });
  assert.deepEqual(decoded, {
    title: "Game", store: "Steam", link: "https://x", salePrice: "10", normalPrice: 20, savings: "50",
    id: "d1", steamAppID: 730, discountPercent: 50, currency: "EUR", image: null, endsAt, enriched: true
  });
});

test("decodePendingDiscountSnapshot respinge preturi si reduceri care nu sunt valori", () => {
  const base = { title: "Game", store: "Steam", link: "https://x", salePrice: "10", normalPrice: "20", savings: 50 };
  assert.notEqual(decodePendingDiscountSnapshot(base), null);
  assert.equal(decodePendingDiscountSnapshot({ ...base, savings: "  " }), null);
  assert.equal(decodePendingDiscountSnapshot({ ...base, savings: Infinity }), null);
  assert.equal(decodePendingDiscountSnapshot({ ...base, salePrice: null }), null);
  assert.equal(decodePendingDiscountSnapshot({ ...base, store: "" }), null);
});
