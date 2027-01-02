import { createExpiringMemory } from "../../shared/expiringMemory.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { CommandCacheSizes, CommandRuntimeCache } from "./commandCacheTypes.js";
import type { DealInfo, FetchResult } from "../../sources/sourceTypes.js";
import { textFrom } from "../../shared/plainValues.js";

const ALL_GAMES = "all";

interface CommandCachesDeps {
  logger: LoggerFunction;
  DEFAULT_CURRENCY: string;
  CACHE_TTL_MS: number;
  DEALS_CURRENCY_CACHE_MAX_SIZE: number;
  SINGLE_CACHE_MAX_SIZE: number;
  DLC_CACHE_MAX_SIZE: number;
  cleanUserCooldowns: () => void;
  getUserCooldownsSize: () => number;
}

export function createCommandCaches(deps: CommandCachesDeps) {
  const {
    logger, DEFAULT_CURRENCY, CACHE_TTL_MS,
    DEALS_CURRENCY_CACHE_MAX_SIZE, SINGLE_CACHE_MAX_SIZE, DLC_CACHE_MAX_SIZE,
    cleanUserCooldowns, getUserCooldownsSize
  } = deps;

  let GLOBAL_CACHE_TTL_MS = 1800000;
  function setGlobalCacheTtl(ms: number): void {
    if (Number.isFinite(ms) && ms > 0) {
      GLOBAL_CACHE_TTL_MS = Math.min(ms, 30 * 60 * 1000);
      logger("INFO", "CACHE", `GLOBAL_CACHE_TTL_MS setat la ${GLOBAL_CACHE_TTL_MS}ms`);
    }
  }

  function normalizeCurrencyKey(c: unknown): string {
    return textFrom(c || DEFAULT_CURRENCY).toUpperCase();
  }

  const updates = createExpiringMemory<FetchResult[]>({ ttlMs: () => GLOBAL_CACHE_TTL_MS, maxEntries: 1 });
  const deals = createExpiringMemory<DealInfo[]>({ ttlMs: () => GLOBAL_CACHE_TTL_MS, maxEntries: DEALS_CURRENCY_CACHE_MAX_SIZE });
  const cache: CommandRuntimeCache = {
    single: createExpiringMemory({ ttlMs: CACHE_TTL_MS, maxEntries: SINGLE_CACHE_MAX_SIZE }),
    dlc: createExpiringMemory({ ttlMs: CACHE_TTL_MS, maxEntries: DLC_CACHE_MAX_SIZE })
  };

  function getUpdatesCacheData(): FetchResult[] | null {
    return updates.get(ALL_GAMES) ?? null;
  }

  function setUpdatesCache(data: FetchResult[] | null): void {
    if (data) updates.set(ALL_GAMES, data);
    else updates.clear();
  }

  function getDealsCacheData(currency: unknown): DealInfo[] | null {
    return deals.get(normalizeCurrencyKey(currency)) ?? null;
  }

  function setDealsCache(currency: unknown, data: DealInfo[]): void {
    deals.set(normalizeCurrencyKey(currency), data);
  }

  function cleanCache(): void {
    for (const memory of [updates, deals, cache.single, cache.dlc]) memory.sweep();
    cleanUserCooldowns();
  }

  function getCacheSizes(): CommandCacheSizes {
    return {
      single: cache.single.size(),
      dlc: cache.dlc.size(),
      updatesValid: updates.get(ALL_GAMES) !== undefined,
      dealsCurrenciesValid: deals.size(),
      userCooldowns: getUserCooldownsSize()
    };
  }

  return {
    setGlobalCacheTtl,
    normalizeCurrencyKey,
    cache,
    getUpdatesCacheData,
    setUpdatesCache,
    getDealsCacheData,
    setDealsCache,
    cleanCache,
    getCacheSizes
  };
}
