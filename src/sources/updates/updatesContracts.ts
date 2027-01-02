import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import type { CollectionFilter, CollectionUpdate } from "../../shared/collectionQueries.js";
import type { TextPerLanguage } from "../../shared/language/botLanguage.js";
import type { CheerioAPI } from "cheerio";
import type { RunConcurrent } from "../../shared/concurrencyPort.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { HttpRequestOptions } from "../httpRequestTypes.js";
import type { NormalizedUpdate, PatchUpdate } from "../sourceTypes.js";
import type { HttpReq, RssParserLike, SchemaDriftErrorClass, WithInflightTimeout } from "./updateHelpers.js";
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
  findOneAndUpdate: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"circuitbreakers", Filter>, update: CollectionUpdate<"circuitbreakers", Update>, options?: Record<string, unknown>) => Promise<CircuitBreakerDoc | null>;
  updateOne: <Filter extends Record<string, unknown>, Update extends Record<string, unknown>>(filter: CollectionFilter<"circuitbreakers", Filter>, update: CollectionUpdate<"circuitbreakers", Update>, options?: Record<string, unknown>) => Promise<unknown>;
}

export interface UpdatesDeps {
  rssParser: RssParserLike;
  circuitBreakerStore: CircuitBreakerStore;
  logger: LoggerFunction;
  adminAlert: (kind: AdminAlertKind, title: TextPerLanguage, body: TextPerLanguage, guildId?: string, subject?: string) => Promise<boolean>;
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
  cleanText: (text: unknown) => string;
  stableUpdateId: (title: unknown, link: unknown) => string;
  normalizeUpdate: (data: PatchUpdate) => NormalizedUpdate;
  safeCheerioLoad: (html: unknown) => CheerioAPI;
  crypto: typeof import("crypto");
  getHttpMetrics: () => { fetchSuccess: number; fetchFail: number };
}


