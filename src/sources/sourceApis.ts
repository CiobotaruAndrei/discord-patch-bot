import type { AbortPredicate, CurrencyCode } from "../types.js";
import type { GameConfig, GameSourceFallback } from "../config/configTypes.js";
import type { DealInfo, FetchDealsOptions, FetchResult, NormalizedUpdate, SteamReviewData, SteamSearchItem } from "./sourceTypes.js";

export type SourceCurrencyCode = CurrencyCode | string | null | undefined;

export interface ListingCandidate {
  href: string;
  text: string;
  position: number;
}

export interface ChooseBestSteamMatchOptions {
  forceGameOnly?: boolean;
}

export interface SteamAppDetailsSummary {
  type?: string;
  name?: string;
  header_image?: string;
  is_free?: boolean;
  platforms?: {
    windows?: boolean;
    mac?: boolean;
    linux?: boolean;
  };
  categories?: Array<{
    id?: number;
    description?: string;
  }>;
  genres?: Array<{
    id?: string;
    description?: string;
  }>;
  pc_requirements?: {
    minimum?: string;
    recommended?: string;
  } | string | readonly string[] | null;
  price_overview?: {
    initial: number;
    final: number;
    discount_percent: number;
    currency?: string;
    final_formatted?: string;
  } | null;
  release_date?: {
    coming_soon?: boolean;
    date?: string;
  };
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
  searchSteamGameByName: (query: string, currencyCode?: SourceCurrencyCode) => Promise<SteamSearchItem[]>;
  levenshtein: (a: string, b: string) => number;
  chooseBestSteamMatch: (items: SteamSearchItem[] | null | undefined, query: string, options?: ChooseBestSteamMatchOptions) => SteamSearchItem | null;
  fetchSteamPriceDetails: (appId: string | number, currencyCode?: SourceCurrencyCode) => Promise<SteamAppDetailsSummary | null>;
  fetchSteamCurrentPlayers: (appId: string | number) => Promise<SteamCurrentPlayersSummary>;
  fetchSteamLatestUpdateSize: (appId: string | number) => Promise<SteamLatestUpdateSizeSummary>;
  extractOfferEndFromHtml: (html: unknown) => string | null;
  extractSteamOfferEndDate: (appId: string | number, currencyCode?: SourceCurrencyCode) => Promise<string | null>;
}

export interface DealsApi {
  fetchSteamReviewData: (appId: string | number) => Promise<SteamReviewData>;
  enrichCacheGet: (dealId: unknown, currency: string) => DealInfo | null;
  enrichCacheSet: (dealId: unknown, enriched: DealInfo, currency: string) => void;
  cleanEnrichedCache: () => void;
  getEnrichedCacheSize: () => number;
  enrichDealData: (deal: DealInfo, currencyCode?: SourceCurrencyCode) => Promise<DealInfo>;
  fetchDeals: (opts?: FetchDealsOptions) => Promise<DealInfo[]>;
  fetchSteamAppPrices: (appIds: readonly string[], currencyCode: SourceCurrencyCode) => Promise<DealInfo[]>;
}

export interface UpdatesApi {
  absoluteUrl: (base: string | undefined, maybeRelative: string | undefined) => string;
  isGoodSteamArticleUrl: (url: unknown) => boolean;
  extractDateScore: (url: string) => number;
  scoreCandidate: (candidate: ListingCandidate, keywords: string[]) => number;
  isLikelyPatchNote: (item: Record<string, unknown>) => boolean;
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
