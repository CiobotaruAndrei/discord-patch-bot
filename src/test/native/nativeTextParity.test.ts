
import test from "node:test";
import assert from "node:assert/strict";
import { cleanText, dealHash, extractAndRankListingCandidates, stableUpdateId } from "../../native/nativeCalls.js";
import { isNativeAddonAvailable } from "../../native/nativeAddon.js";
import { extractAndRankListingCandidatesFallback } from "../../native/typescriptFallbacks.js";
import { itemAt } from "../itemAt.js";

test("addon-ul Rust este incarcat pentru verificarile proiectului", () => {
  assert.equal(isNativeAddonAvailable(), true);
});

const ANCHOR_SAMPLE = [
  { href: "https://x.com/news/2024-01-05/intro", rawText: "  <b>Intro</b>   article  " },
  { href: "https://x.com/news/2024-03-12/big-patch-notes", rawText: "Big patch &amp; update" },
  { href: "https://x.com/blog/no-date-here/teaser", rawText: "Teaser hotfix" },
  { href: "https://x.com/news/2024-03-12/big-patch-notes", rawText: "duplicat cu patch update" },
  { href: "https://x.com/news/2023-11-20/legacy-update", rawText: "Legacy update" }
];

test("extractAndRankListingCandidates: native == fallback pe cazuri variate (paritate)", () => {
  const cases: Array<{ keywords: string[]; max: number }> = [
    { keywords: ["patch", "update"], max: 0 },
    { keywords: ["patch", "update"], max: 2 },
    { keywords: [], max: 0 },
    { keywords: [], max: 3 },
    { keywords: ["inexistent"], max: 0 }
  ];
  for (const { keywords, max } of cases) {
    const native = extractAndRankListingCandidates(ANCHOR_SAMPLE, keywords, max);
    const fallback = extractAndRankListingCandidatesFallback(ANCHOR_SAMPLE, keywords, max);
    assert.deepEqual(native, fallback, `divergenta native/fallback pentru keywords=${JSON.stringify(keywords)} max=${max}`);
  }
});

test("extractAndRankListingCandidates: curata textul, deduplica dupa href, filtreaza scor 0 si ordoneaza", () => {
  const ranked = extractAndRankListingCandidates(ANCHOR_SAMPLE, ["patch", "update"], 0);
  assert.deepEqual(
    ranked.map((c: { href: string }) => c.href),
    ["https://x.com/news/2024-03-12/big-patch-notes", "https://x.com/news/2023-11-20/legacy-update"],
    "intro/teaser scor 0 cad; duplicatul de href e eliminat; scor desc apoi data desc"
  );
  assert.equal(itemAt(ranked, 0).text, "Big patch & update", "textul e curatat de taguri/entitati/spatii inainte de returnare");
});

test("extractAndRankListingCandidates: fara keywords pastreaza tot pe data desc apoi pozitie, deduplicat", () => {
  const ranked = extractAndRankListingCandidates(ANCHOR_SAMPLE, [], 0).map((c: { href: string }) => c.href);
  assert.deepEqual(ranked, [
    "https://x.com/news/2024-03-12/big-patch-notes",
    "https://x.com/news/2024-01-05/intro",
    "https://x.com/news/2023-11-20/legacy-update",
    "https://x.com/blog/no-date-here/teaser"
  ]);
});

test("extractAndRankListingCandidates: max_results taie la cei mai buni; lista goala -> gol", () => {
  assert.equal(extractAndRankListingCandidates(ANCHOR_SAMPLE, [], 2).length, 2);
  assert.deepEqual(extractAndRankListingCandidates([], ["patch"], 0), []);
});

test("listarea ordoneaza dupa data reala din adresa, iar datele imposibile nu conteaza, la fel in Rust si TS", () => {
  const dated: Array<[string, number]> = [
    ["https://x/news/2024-01-15/foo", Date.UTC(2024, 0, 15)],
    ["https://x/news/2024/01/15/foo", Date.UTC(2024, 0, 15)],
    ["https://x/2024-02-29", Date.UTC(2024, 1, 29)],
    ["https://x/2023-02-29", 0],
    ["https://x/2024-02-31", 0],
    ["https://x/1999-12-31", 0],
    ["https://x/2101-01-01", 0],
    ["https://x/2024-13-01", 0],
    ["https://x/2024-00-15", 0],
    ["https://x/news/article-name", 0],
    ["https://x/archive/1999-05-20-old/2024-05-20-new", Date.UTC(2024, 4, 20)],
    ["https://x/5566-77-88/2024-05-20", Date.UTC(2024, 4, 20)],
    ["https://x/2024-13-05/2024-05-20", Date.UTC(2024, 4, 20)],
    ["https://x/2024-02-31/2023-06-10", Date.UTC(2023, 5, 10)]
  ];
  const anchors = dated.map(([href]) => ({ href, rawText: "x" }));
  const expected = [...dated].sort((a, b) => b[1] - a[1]).map(([href]) => href);
  assert.deepEqual(extractAndRankListingCandidates(anchors, [], 0).map(entry => entry.href), expected);
  assert.deepEqual(extractAndRankListingCandidatesFallback(anchors, [], 0).map(entry => entry.href), expected);
});
test("Rust cleanText strips tags and decodes entities", () => {

  assert.equal(cleanText("<p>Hello   <b>world</b>!</p>"), "Hello world !");
  assert.equal(cleanText("Tom &amp; Jerry"), "Tom & Jerry");
  assert.equal(cleanText("It&#39;s &quot;hot&quot;"), "It's \"hot\"");
  assert.equal(cleanText("&NBSP;case-insensitive&AMP;"), "case-insensitive&");
  assert.equal(cleanText("unknown &foo; entity"), "unknown &foo; entity");
  assert.equal(cleanText("  leading\nand\ttrailing  "), "leading and trailing");
  assert.equal(cleanText(""), "");

  assert.equal(cleanText("<span>caf\u00e9 \u2014 \u4e2d\u6587</span>"), "caf\u00e9 \u2014 \u4e2d\u6587");
});

test("Rust stable update ids match SHA256 contract (first 8 bytes, 16 hex)", () => {
  assert.equal(stableUpdateId("Patch", "https://example.com/update"), "c67e53c18e422e9a");
});

test("stable update id is exactly 16 lowercase hex chars regardless of input", () => {
  const samples = [
    ["", ""],
    ["a", "b"],
    ["Some very long title with special chars: éà / 中文 🎮", "https://store.steampowered.com/app/999999?cc=US&l=english"]
  ];
  for (const [title, link] of samples) {
    const id = stableUpdateId(title, link);
    assert.equal(id.length, 16, `expected 16 chars, got ${id.length} for ${JSON.stringify([title, link])}`);
    assert.match(id, /^[0-9a-f]{16}$/, `expected lowercase hex, got ${id}`);
  }
});

test("Rust deal hashes preserve stable Steam, Epic and listing keys", () => {
  assert.equal(dealHash({
    store: "Steam",
    steamAppID: 730,
    title: "Counter-Strike 2",
    salePrice: "9.99",
    normalPrice: "19.99",
    savings: "50"
  }), "588c4a3667a42b4bc834e034e908df6f43c5706e4eeca34f00a2c2f32dbd1135");

  assert.equal(dealHash({
    store: "Epic Games",
    id: "epic_abc-123",
    title: "Some Epic Game",
    salePrice: "5.00",
    normalPrice: "10.00",
    savings: "50"
  }), "74c3be8aae2b79f6e5bdb7a4326743ebbd83c35091255edf8cd55e4f4523ca36");

  assert.equal(dealHash({
    store: "Itch.io",
    title: "Some Listing Game!!!",
    salePrice: "7.50",
    normalPrice: "15.00",
    savings: "50"
  }), "565fa75d8132e46c5763d5d933f6cf9c0d52c349a5d03ccf3d85a554deeb5916");
});
export {};
