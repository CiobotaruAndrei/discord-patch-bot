import type { NormalizedGameConfig } from "./gameConfigSchemas.js";
import type { GameCatalog } from "./gameCatalog.js";

export type GameType = NormalizedGameConfig["type"];

export interface GameSourceFallback {
  readonly type: GameType;
  readonly url?: string | undefined;
  readonly listingUrl?: string | undefined;
  readonly listingUrls?: readonly string[] | undefined;
  readonly baseUrl?: string | undefined;
}

export interface GameConfig {
  readonly key: string;
  readonly name: string;
  readonly type?: GameType;
  readonly appId?: string | undefined;
  readonly listingUrl?: string | undefined;
  readonly listingUrls?: readonly string[] | undefined;
  readonly baseUrl?: string | undefined;
  readonly articleHrefRegex?: string | undefined;
  readonly requireKeywords?: readonly string[] | undefined;
  readonly thumbnail?: string | undefined;
  readonly url?: string | undefined;
  readonly aliases?: readonly string[] | undefined;
  readonly upCRD?: 0 | 1 | undefined;
  readonly fallbacks?: readonly GameSourceFallback[] | undefined;
}

export interface BotConfig {
  checkIntervalMinutes?: number | undefined;
  games: readonly NormalizedGameConfig[];
}

export interface ConfigLoadResult {
  config: BotConfig;
  games: readonly NormalizedGameConfig[];
  catalog: GameCatalog;
  configPath: string;
}

export type { NormalizedGameConfig } from "./gameConfigSchemas.js";
