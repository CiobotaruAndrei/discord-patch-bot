"use strict";

import { createExpiringMemory } from "../../shared/expiringMemory.js";
import type { GameConfig } from "../../config/configTypes.js";
import { findGameKeys } from "./gameKeyMatching.js";
import { catalogFor } from "../../config/gameCatalog.js";
import { textFrom } from "../../shared/plainValues.js";

export type FindGameResult = {
  game: GameConfig | null;
  suggestion: GameConfig | null;
};

interface GameLookupCacheDeps {
  MAX_FUZZY_SEARCH_INPUT: number;
}

const FIND_GAME_CACHE_MAX = 200;

export function createGameLookupCache({ MAX_FUZZY_SEARCH_INPUT }: GameLookupCacheDeps) {
  const findGameCache = createExpiringMemory<FindGameResult>({ maxEntries: FIND_GAME_CACHE_MAX });
  const findGameCacheGuard: {
    hash: string;
    gamesRef: readonly GameConfig[] | null;
    gamesByKey: Map<string, GameConfig>;
  } = { hash: "", gamesRef: null, gamesByKey: new Map() };

  function refreshGuard(games: readonly GameConfig[]): string {
    if (findGameCacheGuard.gamesRef === games && findGameCacheGuard.hash) {
      return findGameCacheGuard.hash;
    }
    if (findGameCacheGuard.hash) findGameCache.clear();
    const hash = games.map(game => String(game.key)).join("|");
    const byKey = new Map<string, GameConfig>();
    for (const game of games) byKey.set(String(game.key), game);
    findGameCacheGuard.hash = hash;
    findGameCacheGuard.gamesRef = games;
    findGameCacheGuard.gamesByKey = byKey;
    return hash;
  }

  function rememberFindGameResult(cacheKey: string, result: FindGameResult): FindGameResult {
    findGameCache.set(cacheKey, result);
    return result;
  }

  function findGameAndSuggestion(text: unknown, games: readonly GameConfig[]): FindGameResult {
    const hash = refreshGuard(games);
    const search = textFrom(text).toLowerCase().replace(/[-_]/g, " ").trim().slice(0, MAX_FUZZY_SEARCH_INPUT);
    const cacheKey = `${hash}::${search}`;
    const cached = findGameCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const sameTitle = catalogFor(games).byKeyOrAlias(search);
    if (sameTitle) return rememberFindGameResult(cacheKey, { game: sameTitle, suggestion: null });

    const { gameKey, suggestionKey } = findGameKeys(text, games, MAX_FUZZY_SEARCH_INPUT);
    const lookup = findGameCacheGuard.gamesByKey;
    const result: FindGameResult = {
      game: gameKey ? lookup.get(gameKey) || null : null,
      suggestion: suggestionKey ? lookup.get(suggestionKey) || null : null
    };
    return rememberFindGameResult(cacheKey, result);
  }

  function getFindGameCacheSize(): number {
    return findGameCache.size();
  }

  function clearFindGameCache(): void {
    findGameCache.clear();
    findGameCacheGuard.hash = "";
    findGameCacheGuard.gamesRef = null;
    findGameCacheGuard.gamesByKey = new Map();
  }

  return { findGameAndSuggestion, getFindGameCacheSize, clearFindGameCache };
}
