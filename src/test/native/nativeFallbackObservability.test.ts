import test from "node:test";
import * as fuzzy from "../../native/fuzzy.js";
import assert from "node:assert/strict";
import * as metrics from "../../native/fuzzyFallbackMetrics.js";

test("recordNativeFallback: numara per-functie", () => {
  metrics.resetNativeFallbackTotals();
  assert.deepEqual(fuzzy.getNativeFallbackTotals(), {}, "reset -> niciun contor");

  fuzzy.recordNativeFallback("extractAndRankListingCandidates", new Error("boom"));
  fuzzy.recordNativeFallback("extractAndRankListingCandidates", new Error("boom2"));
  fuzzy.recordNativeFallback("analyzeUrlHost", new Error("x"));

  const totals = fuzzy.getNativeFallbackTotals();
  assert.equal(totals.extractAndRankListingCandidates, 2, "extractAndRankListingCandidates numarat de 2 ori");
  assert.equal(totals.analyzeUrlHost, 1, "analyzeUrlHost numarat o data");
});

test("recordNativeFallback: log-ul este throttled per functie (o data per fereastra), dar counter-ul creste mereu", () => {
  metrics.resetNativeFallbackTotals();
  const originalWarn = console.warn;
  let warnCount = 0;
  console.warn = () => { warnCount++; };
  try {
    fuzzy.recordNativeFallback("inspectMagic", new Error("a"));
    fuzzy.recordNativeFallback("inspectMagic", new Error("b"));
    fuzzy.recordNativeFallback("inspectMagic", new Error("c"));
    fuzzy.recordNativeFallback("scanYara", new Error("d"));
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnCount, 2, "log o singura data per functie in fereastra (inspectMagic + scanYara)");
  assert.equal(fuzzy.getNativeFallbackTotals().inspectMagic, 3, "counter-ul creste la fiecare fallback, chiar daca log-ul e throttled");
});

test("NATIVE_FALLBACK_FUNCTIONS enumera doar functiile inca native-primary (cele care pot face fallback)", () => {
  for (const fn of ["extractAndRankListingCandidates", "inspectUntrustedContent", "inspectMagic", "scanYara", "analyzeUrlHost"]) {
    assert.ok(fuzzy.NATIVE_FALLBACK_FUNCTIONS.includes(fn), `lista canonica include ${fn}`);
  }
  assert.equal(fuzzy.NATIVE_FALLBACK_FUNCTIONS.length, 5);
});

test("functiile cu fallback raman corecte si nu incrementeaza counter-ul cand nativul nu arunca", () => {
  metrics.resetNativeFallbackTotals();
  assert.equal(fuzzy.extractAndRankListingCandidates([{ href: "https://x.test/2024-05-20/post", rawText: "Patch" }], ["patch"], 1).length, 1);
  assert.deepEqual(fuzzy.getNativeFallbackTotals(), {}, "apel reusit (nativ sau absent) nu incrementeaza counter-ul de esecuri native");
});
