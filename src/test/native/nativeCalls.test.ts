import test from "node:test";
import assert from "node:assert/strict";
import { callNative, callNativeAsync } from "../../native/nativeCalls.js";
import { getNativeFallbackTotals, resetNativeFallbackTotals } from "../../native/nativeFallbackMetrics.js";

const text = (raw: string): string | null => raw === "stricat" ? null : raw.toUpperCase();
const crash = (): string => { throw new Error("addon oprit"); };

test("callNative: raspunsul valid ajunge la cel care l-a cerut si nu se numara ca esec", async () => {
  resetNativeFallbackTotals();
  assert.equal(callNative("inspectMagic", () => "ok", text), "OK");
  assert.equal(await callNativeAsync("scanYara", async () => "ok", text), "OK");
  assert.deepEqual(getNativeFallbackTotals(), {});
});

test("callNative: o functie care lipseste din addon trece pe varianta TypeScript fara sa fie esec", async () => {
  resetNativeFallbackTotals();
  assert.equal(callNative<string, string>("inspectMagic", () => undefined, text), null);
  assert.equal(await callNativeAsync<string, string>("scanYara", () => undefined, text), null);
  assert.deepEqual(getNativeFallbackTotals(), {});
});

test("callNative: o exceptie sau un raport stricat se numara si intoarce null, ca apelantul sa treaca pe TypeScript", async () => {
  resetNativeFallbackTotals();
  assert.equal(callNative("inspectMagic", crash, text), null);
  assert.equal(callNative("inspectMagic", () => "stricat", text), null);
  assert.equal(await callNativeAsync("scanYara", async () => crash(), text), null);
  assert.equal(await callNativeAsync("scanYara", async () => "stricat", text), null);
  assert.deepEqual(getNativeFallbackTotals(), { inspectMagic: 2, scanYara: 2 });
});
