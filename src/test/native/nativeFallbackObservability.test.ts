import test from "node:test";
import * as fuzzy from "../../native/fuzzy.js";
import assert from "node:assert/strict";
import * as metrics from "../../native/fuzzyFallbackMetrics.js";

test("recordNativeFallback: numara per-functie", () => {
  metrics.resetNativeFallbackTotals();
  assert.deepEqual(fuzzy.getNativeFallbackTotals(), {}, "reset -> niciun contor");

  fuzzy.recordNativeFallback("extractAndRankListingCandidates", new Error("boom"));
  fuzzy.recordNativeFallback("extractAndRankListingCandidates", new Error("boom2"));
  fuzzy.recordNativeFallback("findGameKeys", new Error("x"));

  const totals = fuzzy.getNativeFallbackTotals();
  assert.equal(totals.extractAndRankListingCandidates, 2, "extractAndRankListingCandidates numarat de 2 ori");
  assert.equal(totals.findGameKeys, 1, "findGameKeys numarat o data");
});

test("recordNativeFallback: log-ul este throttled per functie (o data per fereastra), dar counter-ul creste mereu", () => {
  metrics.resetNativeFallbackTotals();
  const originalWarn = console.warn;
  let warnCount = 0;
  console.warn = () => { warnCount++; };
  try {
    fuzzy.recordNativeFallback("chooseBestSteamMatch", new Error("a"));
    fuzzy.recordNativeFallback("chooseBestSteamMatch", new Error("b"));
    fuzzy.recordNativeFallback("chooseBestSteamMatch", new Error("c"));
    fuzzy.recordNativeFallback("extractDateScore", new Error("d"));
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnCount, 2, "log o singura data per functie in fereastra (chooseBestSteamMatch + extractDateScore)");
  assert.equal(fuzzy.getNativeFallbackTotals().chooseBestSteamMatch, 3, "counter-ul creste la fiecare fallback, chiar daca log-ul e throttled");
});

test("NATIVE_FALLBACK_FUNCTIONS enumera doar functiile inca native-primary (cele care pot face fallback)", () => {
  for (const fn of ["extractAndRankListingCandidates", "chooseBestSteamMatch", "isGoodSteamArticleUrl", "extractDateScore", "inspectUntrustedContent", "inspectMagic", "scanYara", "analyzeUrlHost"]) {
    assert.ok(fuzzy.NATIVE_FALLBACK_FUNCTIONS.includes(fn), `lista canonica include ${fn}`);
  }
  assert.equal(fuzzy.NATIVE_FALLBACK_FUNCTIONS.length, 8);
  for (const tsPrimary of ["dealPassesFilters", "findGameKeys"]) {
    assert.ok(!fuzzy.NATIVE_FALLBACK_FUNCTIONS.includes(tsPrimary), `${tsPrimary} este TS-primary, nu mai face fallback nativ`);
  }
});

test("functiile cu fallback raman corecte si nu incrementeaza counter-ul cand nativul nu arunca", () => {
  metrics.resetNativeFallbackTotals();
  assert.equal(typeof fuzzy.extractDateScore("https://x.test/2024-05-20/post"), "number", "extractDateScore returneaza numar");
  assert.deepEqual(fuzzy.getNativeFallbackTotals(), {}, "apel reusit (nativ sau absent) nu incrementeaza counter-ul de esecuri native");
});
