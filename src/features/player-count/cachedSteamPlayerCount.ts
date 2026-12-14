import { numberOrNull, recordOf, textOf } from "../../shared/unknownValues.js";
import type { RedisCache } from "../../infra/redis/redisCache.js";

interface SteamCurrentPlayers {
  appId: string;
  playerCount: number;
  success: boolean;
}

type FetchSteamCurrentPlayers = (appId: string | number) => Promise<SteamCurrentPlayers>;

interface CachedSteamPlayerCountDeps {
  fetchSteamCurrentPlayers: FetchSteamCurrentPlayers;
  cache: Pick<RedisCache, "getJson" | "setJson">;
  ttlSeconds: number;
}

function decodeSteamCurrentPlayers(value: unknown): SteamCurrentPlayers | null {
  const stored = recordOf(value);
  const appId = textOf(stored.appId);
  const playerCount = numberOrNull(stored.playerCount);
  return appId && playerCount !== null ? { appId, playerCount, success: stored.success === true } : null;
}

function playerCountCacheKey(appId: string | number): string {
  return `player-count:steam:${appId}`;
}

function createCachedSteamPlayerCount(deps: CachedSteamPlayerCountDeps): FetchSteamCurrentPlayers {
  const { fetchSteamCurrentPlayers, cache, ttlSeconds } = deps;

  return async function fetchSteamCurrentPlayersCached(appId: string | number): Promise<SteamCurrentPlayers> {
    const key = playerCountCacheKey(appId);
    const cached = await cache.getJson(key, decodeSteamCurrentPlayers);
    if (cached && cached.success) return cached;
    const fresh = await fetchSteamCurrentPlayers(appId);
    if (fresh.success) await cache.setJson(key, fresh, ttlSeconds);
    return fresh;
  };
}

export default { createCachedSteamPlayerCount, playerCountCacheKey };
