import { timeNow } from "../../shared/clock.js";

export const STEAM_LOOKUP_TTL_MS = 5 * 60_000;
export const STEAM_LOOKUP_MAX_ENTRIES = 300;

interface CachedLookup<T> {
  value: T;
  expiresAt: number;
}

interface SteamLookupCacheOptions<T> {
  worthKeeping: (value: T) => boolean;
  now?: () => number;
}

export function createSteamLookupCache<T>({ worthKeeping, now = timeNow }: SteamLookupCacheOptions<T>) {
  const entries = new Map<string, CachedLookup<T>>();
  const loading = new Map<string, Promise<T>>();

  async function load(key: string, fetchFresh: () => Promise<T>): Promise<T> {
    const value = await fetchFresh();
    if (worthKeeping(value)) {
      entries.delete(key);
      entries.set(key, { value, expiresAt: now() + STEAM_LOOKUP_TTL_MS });
      const oldest = entries.keys().next().value;
      if (entries.size > STEAM_LOOKUP_MAX_ENTRIES && oldest !== undefined) entries.delete(oldest);
    }
    return value;
  }

  return async function lookup(key: string, fetchFresh: () => Promise<T>): Promise<T> {
    const cached = entries.get(key);
    if (cached && cached.expiresAt > now()) return structuredClone(cached.value);
    entries.delete(key);

    const pending = loading.get(key);
    if (pending) return structuredClone(await pending.catch(() => load(key, fetchFresh)));

    const own = load(key, fetchFresh).finally(() => { loading.delete(key); });
    loading.set(key, own);
    return structuredClone(await own);
  };
}
