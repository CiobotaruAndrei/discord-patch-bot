import { timeNow } from "../shared/clock.js";
import { errorMessage } from "../shared/errors.js";

const nativeFallbackTotals = new Map<string, number>();
const nativeFallbackLastLogged = new Map<string, number>();
const NATIVE_FALLBACK_LOG_THROTTLE_MS = 60_000;

export const NATIVE_FALLBACK_FUNCTIONS = [
  "extractAndRankListingCandidates",
  "inspectUntrustedContent",
  "inspectMagic",
  "scanYara",
  "analyzeUrlHost"
] as const;

export type NativeFallbackFunction = typeof NATIVE_FALLBACK_FUNCTIONS[number];

export function recordNativeFallback(fnName: NativeFallbackFunction, err: unknown): void {
  const total = (nativeFallbackTotals.get(fnName) || 0) + 1;
  nativeFallbackTotals.set(fnName, total);
  const now = timeNow();
  const last = nativeFallbackLastLogged.get(fnName) || 0;
  if (now - last >= NATIVE_FALLBACK_LOG_THROTTLE_MS) {
    nativeFallbackLastLogged.set(fnName, now);
    console.warn(
      `[NATIVE] Apelul nativ \`${fnName}\` a esuat — folosesc fallback TypeScript (total ${total}). `
      + "Risc de divergenta de rezultat/performanta fata de Rust; verifica build-ul nativ.",
      errorMessage(err)
    );
  }
}

export function getNativeFallbackTotals(): Record<string, number> {
  return Object.fromEntries(nativeFallbackTotals);
}
export function resetNativeFallbackTotals(): void {
  nativeFallbackTotals.clear();
  nativeFallbackLastLogged.clear();
}
