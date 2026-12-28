import type { TextPerLanguage } from "../../shared/language/botLanguage.js";
import type { CheerioAPI } from "cheerio";
import type { RunConcurrent } from "../../shared/concurrencyPort.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { HttpRequestOptions } from "../httpRequestTypes.js";
import type { FetchResult, NormalizedUpdate, PatchUpdate } from "../sourceTypes.js";
import type { HttpReq, RssParserLike, SchemaDriftErrorClass, TrackInflight, WithInflightTimeout } from "./updateHelpers.js";
import type { CircuitBreakerStore } from "./circuitBreakerStore.js";

export type ConditionalGet = (
  url: string,
  parse: (data: unknown) => NormalizedUpdate | Promise<NormalizedUpdate>,
  options?: HttpRequestOptions
) => Promise<NormalizedUpdate>;

export interface CircuitBreakerDoc {
  _id: string;
  fails?: number;
  cooldownUntil?: Date | string | null;
  alertSent?: boolean;
  schemaDriftFails?: number;
  schemaDriftAlertSent?: boolean;
}

export interface CircuitBreakerModelLike {
  findOneAndUpdate(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<CircuitBreakerDoc | null>;
  updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

export interface UpdatesDeps {
  rssParser: RssParserLike;
  circuitBreakerStore: CircuitBreakerStore;
  logger: LoggerFunction;
  adminAlert: (kind: string, title: TextPerLanguage, body: TextPerLanguage) => Promise<boolean>;
  runConcurrent: RunConcurrent;
  SchemaDriftError: SchemaDriftErrorClass;
  FETCH_CONCURRENCY: number;
  FETCH_CONCURRENCY_STEAM: number;
  FETCH_CONCURRENCY_EPIC: number;
  FETCH_CONCURRENCY_LISTING: number;
  FETCH_CONCURRENCY_DRIVER: number;
  CIRCUIT_BREAKER_FAIL_THRESHOLD: number;
  CIRCUIT_BREAKER_COOLDOWN_MS: number;
  CIRCUIT_BREAKER_JITTER_MS: number;
  SCHEMA_DRIFT_THRESHOLD: number;
  httpReq: HttpReq;
  conditionalGet: ConditionalGet;
  fetchWithProxy: (targetUrl: string, options?: HttpRequestOptions) => Promise<string>;
  withInflightTimeout: WithInflightTimeout;
  trackInflight: TrackInflight;
  cleanText: (text: unknown) => string;
  stableUpdateId: (title: unknown, link: unknown) => string;
  normalizeUpdate: (data: PatchUpdate) => NormalizedUpdate;
  safeCheerioLoad: (html: unknown) => CheerioAPI;
  crypto: typeof import("crypto");
  getHttpMetrics(): { fetchSuccess: number; fetchFail: number };
  executeFetchWithCircuitBreaker?: (game: GameConfig) => Promise<FetchResult>;
}


