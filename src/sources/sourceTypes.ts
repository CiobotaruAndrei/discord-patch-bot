import type { CurrencyCode, PriceValue } from "../shared/currencyTypes.js";
import type { GameConfig } from "../config/configTypes.js";

export type AbortPredicate = (() => boolean) | null;

export interface PatchUpdate {
  id?: string | undefined;
  title?: string | undefined;
  url?: string;
  link?: string | undefined;
  summary?: string;
  excerpt?: string;
  content?: string;
  fullText?: string;
  publishedAt?: string | Date;
  date?: string | Date;
  timestamp?: string | Date | undefined;
  author?: string;
  aliasIds?: readonly string[] | null;
  image?: string | null;
  thumbnail?: string | null | undefined;
  [key: string]: unknown;
}

export interface NormalizedUpdate {
  id: string;
  title: string;
  link: string;
  excerpt: string;
  fullText: string;
  image: string | null;
  thumbnail: string | null;
  timestamp: string;
  aliasIds?: readonly string[];
}

export interface EmbeddableUpdate {
  title?: string | undefined;
  link?: string | undefined;
  excerpt?: string;
  image?: string | null | undefined;
  thumbnail?: string | null | undefined;
  timestamp?: string | Date | undefined;
}

export type SourceFetchOutcome = "ok" | "no-update" | "transient-error" | "permanent-error" | "schema-drift" | "rate-limited";

export interface FetchResult {
  game: GameConfig;
  latest: NormalizedUpdate | null;
  error: string | null;
  outcome?: SourceFetchOutcome;
}

export interface DealInfo {
  id?: string;
  title?: string | undefined;
  url?: string;
  link?: string;
  store?: string;
  appId?: string;
  steamAppID?: string | number | null;
  normalPrice?: PriceValue;
  salePrice?: PriceValue | undefined;
  savings?: PriceValue;
  discountPercent?: number;
  popularityScore?: number;
  totalReviews?: number;
  qualityScore?: number;
  currency?: CurrencyCode | string;
  convertedPrice?: { amount: number; currency: string };
  image?: string | null;
  thumbnail?: string | null;
  endsAt?: string | Date | null | undefined;
  endDateStr?: string | null | undefined;
  extraDetails?: string | undefined;
  enriched?: boolean | undefined;
  partialStoreFeed?: boolean;
  lowestSeen?: { price: number; isCurrent: boolean; days: number };
}

export interface ValidatedDealInfo extends DealInfo {
  title: string;
  link: string;
  store: string;
  normalPrice: PriceValue;
  salePrice: PriceValue;
  savings: PriceValue;
}
interface DlcInfo {
  name: string;
  price: string;
}

export interface DlcCacheEntry {
  dlcList: DlcInfo[];
  title: string;
  appId: string | number;
  thumbUrl: string;
  totalExtracted: number;
}

export interface SteamSearchItem {
  id?: string | number;
  name?: string | undefined;
  type?: string | undefined;
  tiny_image?: string | undefined;
  price?: unknown;
  [key: string]: unknown;
}

export interface SteamReviewData {
  totalReviews: number;
  qualityPercent: number;
  success: boolean;
}

export interface FetchDealsOptions {
  currency?: CurrencyCode | string;
  fromCron?: boolean;
}
