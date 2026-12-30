import { createExpiringMemory } from "../../shared/expiringMemory.js";
import { createSharedRequests } from "../../shared/sharedRequests.js";

export const STEAM_LOOKUP_TTL_MS = 5 * 60_000;
export const STEAM_LOOKUP_MAX_ENTRIES = 300;

interface SteamLookupCacheOptions<T> {
  worthKeeping: (value: T) => boolean;
  now?: () => number;
}

export function createSteamLookupCache<T>({ worthKeeping, now }: SteamLookupCacheOptions<T>) {
  const answers = createExpiringMemory<T>({ ttlMs: STEAM_LOOKUP_TTL_MS, maxEntries: STEAM_LOOKUP_MAX_ENTRIES, now });
  const request = createSharedRequests<T>();

  async function load(key: string, fetchFresh: () => Promise<T>): Promise<T> {
    const value = await fetchFresh();
    if (worthKeeping(value)) answers.set(key, value);
    return value;
  }

  return async function lookup(key: string, fetchFresh: () => Promise<T>): Promise<T> {
    const known = answers.get(key);
    if (known !== undefined) return structuredClone(known);
    let startedHere = false;
    const start = (): Promise<T> => {
      startedHere = true;
      return load(key, fetchFresh);
    };
    try {
      return structuredClone(await request(key, start));
    } catch (error) {
      if (startedHere) throw error;
      return structuredClone(await load(key, fetchFresh));
    }
  };
}
