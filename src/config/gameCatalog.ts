import { createHash } from "node:crypto";
import { normalizeGameTitle } from "../shared/gameTitleMatching.js";
import type { GameConfig, GameType, NormalizedGameConfig } from "./configTypes.js";
import { GAME_CATALOG_SCHEMA_VERSION } from "./gameCatalogSchema.js";

export function normalizeGameKey(value: string): string {
  return normalizeGameTitle(value);
}

export interface CatalogGame {
  key: string;
  name: string;
  aliases?: readonly string[];
  type?: GameType;
  appId?: string;
}

export interface GameCatalog<G extends CatalogGame = NormalizedGameConfig> {
  readonly schemaVersion: number;
  readonly contentVersion: string;
  readonly size: number;
  has(key: string | null | undefined): boolean;
  byKey(key: string | null | undefined): G | null;
  byKeyOrAlias(value: string | null | undefined): G | null;
}
function contentFingerprint(games: readonly CatalogGame[]): string {
  const hash = createHash("sha256");
  hash.update(String(GAME_CATALOG_SCHEMA_VERSION));
  for (const game of games) {
    hash.update(" ");
    hash.update(JSON.stringify(game));
  }
  return hash.digest("hex").slice(0, 16);
}

export function createGameCatalog<G extends CatalogGame>(games: readonly G[]): GameCatalog<G> {
  const ordered: readonly G[] = Object.freeze([...games]);
  const byExactKey = new Map<string, G>();
  const bySearchTerm = new Map<string, G>();

  for (const game of ordered) {
    if (!byExactKey.has(game.key)) byExactKey.set(game.key, game);
    for (const term of [game.key, game.name, ...(game.aliases ?? [])]) {
      const normalized = normalizeGameKey(String(term));
      if (normalized && !bySearchTerm.has(normalized)) bySearchTerm.set(normalized, game);
    }
  }

  const contentVersion = contentFingerprint(ordered);

  return {
    schemaVersion: GAME_CATALOG_SCHEMA_VERSION,
    contentVersion,
    size: ordered.length,
    has: key => (key ? byExactKey.has(key) : false),
    byKey: key => (key ? byExactKey.get(key) ?? null : null),
    byKeyOrAlias: value => {
      const normalized = normalizeGameKey(String(value ?? ""));
      return normalized ? bySearchTerm.get(normalized) ?? null : null;
    }
  };
}

const catalogsByGameList = new WeakMap<readonly GameConfig[], GameCatalog<GameConfig>>();

export function catalogFor(games: readonly GameConfig[]): GameCatalog<GameConfig> {
  const cached = catalogsByGameList.get(games);
  if (cached) return cached;
  const catalog = createGameCatalog(games);
  catalogsByGameList.set(games, catalog);
  return catalog;
}

export async function findSteamGame<Found>(
  games: readonly GameConfig[],
  query: string,
  searchSteam: () => Promise<Found | null>
): Promise<Found | { id: string; name: string } | null> {
  const game = catalogFor(games).byKeyOrAlias(query);
  if (!game) return searchSteam();
  return game.appId ? { id: game.appId, name: game.name } : null;
}

export function findGameByKey(games: readonly GameConfig[], key: string | null | undefined): GameConfig | null {
  return catalogFor(games).byKey(key);
}

export function findGameByName(games: readonly GameConfig[], query: string): GameConfig | null {
  const catalog = catalogFor(games);
  return catalog.byKey(query) ?? catalog.byKeyOrAlias(query);
}
