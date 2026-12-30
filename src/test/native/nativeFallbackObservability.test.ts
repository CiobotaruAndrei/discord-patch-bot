import test from "node:test";
import { extractAndRankListingCandidates } from "../../native/nativeCalls.js";
import assert from "node:assert/strict";
import * as metrics from "../../native/nativeFallbackMetrics.js";

test("recordNativeFallback: numara per-functie", () => {
  metrics.resetNativeFallbackTotals();
  assert.deepEqual(metrics.getNativeFallbackTotals(), {}, "reset -> niciun contor");

  metrics.recordNativeFallback("extractAndRankListingCandidates", new Error("boom"));
  metrics.recordNativeFallback("extractAndRankListingCandidates", new Error("boom2"));
  metrics.recordNativeFallback("analyzeUrlHost", new Error("x"));

  const totals = metrics.getNativeFallbackTotals();
  assert.equal(totals.extractAndRankListingCandidates, 2, "extractAndRankListingCandidates numarat de 2 ori");
  assert.equal(totals.analyzeUrlHost, 1, "analyzeUrlHost numarat o data");
});

test("recordNativeFallback: log-ul este throttled per functie (o data per fereastra), dar counter-ul creste mereu", () => {
  metrics.resetNativeFallbackTotals();
  const originalWarn = console.warn;
  let warnCount = 0;
  console.warn = () => { warnCount++; };
  try {
    metrics.recordNativeFallback("inspectMagic", new Error("a"));
    metrics.recordNativeFallback("inspectMagic", new Error("b"));
    metrics.recordNativeFallback("inspectMagic", new Error("c"));
    metrics.recordNativeFallback("scanYara", new Error("d"));
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnCount, 2, "log o singura data per functie in fereastra (inspectMagic + scanYara)");
  assert.equal(metrics.getNativeFallbackTotals().inspectMagic, 3, "counter-ul creste la fiecare fallback, chiar daca log-ul e throttled");
});

test("NATIVE_FALLBACK_FUNCTIONS enumera doar functiile inca native-primary (cele care pot face fallback)", () => {
  for (const fn of ["extractAndRankListingCandidates", "inspectUntrustedContent", "inspectMagic", "scanYara", "analyzeUrlHost"] as const) {
    assert.ok(metrics.NATIVE_FALLBACK_FUNCTIONS.includes(fn), `lista canonica include ${fn}`);
  }
  assert.equal(metrics.NATIVE_FALLBACK_FUNCTIONS.length, 5);
});

test("functiile cu fallback raman corecte si nu incrementeaza counter-ul cand nativul nu arunca", () => {
  metrics.resetNativeFallbackTotals();
  assert.equal(extractAndRankListingCandidates([{ href: "https://x.test/2024-05-20/post", rawText: "Patch" }], ["patch"], 1).length, 1);
  assert.deepEqual(metrics.getNativeFallbackTotals(), {}, "apel reusit (nativ sau absent) nu incrementeaza counter-ul de esecuri native");
});
