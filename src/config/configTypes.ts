import type { NormalizedGameConfig, NormalizedGameSourceFallback } from "./gameConfigSchemas.js";
import type { GameCatalog } from "./gameCatalog.js";

export type GameType = NormalizedGameConfig["type"];

export interface GameSourceFallback {
  readonly type: GameType;
  readonly url?: string;
  readonly listingUrl?: string;
  readonly listingUrls?: readonly string[];
  readonly baseUrl?: string;
}

export interface GameConfig {
  readonly key: string;
  readonly name: string;
  readonly type?: GameType;
  readonly appId?: string;
  readonly listingUrl?: string;
  readonly listingUrls?: readonly string[];
  readonly baseUrl?: string;
  readonly articleHrefRegex?: string;
  readonly requireKeywords?: readonly string[];
  readonly thumbnail?: string;
  readonly url?: string;
  readonly aliases?: readonly string[];
  readonly upCRD?: 0 | 1;
  readonly fallbacks?: readonly GameSourceFallback[];
}

export interface BotConfig {
  checkIntervalMinutes?: number;
  games: readonly NormalizedGameConfig[];
}

export interface ConfigLoadResult {
  config: BotConfig;
  games: readonly NormalizedGameConfig[];
  catalog: GameCatalog;
  configPath: string;
}

export type { NormalizedGameConfig, NormalizedGameSourceFallback } from "./gameConfigSchemas.js";
export type { GameCatalog } from "./gameCatalog.js";
