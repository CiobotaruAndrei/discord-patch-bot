import type { CurrencyCode } from "../shared/currencyTypes.js";
import type { GameConfig, GameSourceFallback } from "../config/configTypes.js";
import type { DealInfo, FetchDealsOptions, FetchResult, NormalizedUpdate, SteamReviewData, AbortPredicate } from "./sourceTypes.js";

type SourceCurrencyCode = CurrencyCode | string | null | undefined;

export interface SteamGame {
  id: string;
  name: string;
}

export interface SteamAppDetailsSummary {
  type?: string | undefined;
  name?: string | undefined;
  header_image?: string | undefined;
  is_free?: boolean | undefined;
  platforms?: {
    windows?: boolean | undefined;
    mac?: boolean | undefined;
    linux?: boolean | undefined;
  } | undefined;
  categories?: Array<{
    id?: number | undefined;
    description?: string | undefined;
  }> | undefined;
  genres?: Array<{
    id?: string | undefined;
    description?: string | undefined;
  }> | undefined;
  pc_requirements?: {
    minimum?: string | undefined;
    recommended?: string | undefined;
  } | string | readonly string[] | null | undefined;
  price_overview?: {
    initial: number;
    final: number;
    discount_percent: number;
    currency?: string | undefined;
    final_formatted?: string | undefined;
  } | null | undefined;
  release_date?: {
    coming_soon?: boolean | undefined;
    date?: string | undefined;
  } | undefined;
}

export interface SteamCurrentPlayersSummary {
  appId: string;
  playerCount: number;
  success: boolean;
}

export interface SteamLatestUpdateSizeSummary {
  size: string | null;
  title: string | null;
  publishedAt: Date | null;
  sourceUrl: string | null;
}

export interface SteamSourceApi {
  findSteamGame: (games: readonly GameConfig[], query: string, currencyCode?: SourceCurrencyCode) => Promise<SteamGame | null>;
  fetchSteamPriceDetails: (appId: string | number, currencyCode?: SourceCurrencyCode) => Promise<SteamAppDetailsSummary | null>;
  fetchSteamCurrentPlayers: (appId: string | number) => Promise<SteamCurrentPlayersSummary>;
  fetchSteamLatestUpdateSize: (appId: string | number) => Promise<SteamLatestUpdateSizeSummary>;
  extractOfferEndFromHtml: (html: unknown) => string | null;
  extractSteamOfferEndDate: (appId: string | number, currencyCode?: SourceCurrencyCode) => Promise<string | null>;
}

export interface DealsApi {
  fetchSteamReviewData: (appId: string | number) => Promise<SteamReviewData>;
  cleanEnrichedCache: () => void;
  getEnrichedCacheSize: () => number;
  enrichDealData: (deal: DealInfo, currencyCode?: SourceCurrencyCode) => Promise<DealInfo>;
  fetchDeals: (opts?: FetchDealsOptions) => Promise<DealInfo[]>;
  fetchSteamAppPrices: (appIds: readonly string[], currencyCode: SourceCurrencyCode) => Promise<DealInfo[]>;
}

export interface UpdatesApi {
  absoluteUrl: (base: string | undefined, maybeRelative: string | undefined) => string;
  fetchSteamUpdate: (game: GameConfig) => Promise<NormalizedUpdate>;
  fetchListingBasedUpdate: (game: GameConfig) => Promise<NormalizedUpdate>;
  fetchFortniteUpdate: () => Promise<NormalizedUpdate>;
  fetchAmdUpdate: (game: GameConfig) => Promise<NormalizedUpdate>;
  fetchIntelUpdate: (game: GameConfig) => Promise<NormalizedUpdate>;
  fetchMinecraftUpdate: () => Promise<NormalizedUpdate>;
  fetchRobloxUpdate: () => Promise<NormalizedUpdate>;
  fetchNvidiaUpdate: (game: GameConfig) => Promise<NormalizedUpdate>;
  fetchGameUpdate: (game: GameConfig) => Promise<NormalizedUpdate>;
  applyFallbackSource: (game: GameConfig, fallback: GameSourceFallback) => GameConfig;
  executeFetchWithCircuitBreaker: (game: GameConfig) => Promise<FetchResult>;
  sourceConcurrencyGroup: (game: GameConfig) => string;
  getLatestForAllGames: (games: readonly GameConfig[], shouldAbort?: AbortPredicate) => Promise<FetchResult[]>;
}
