import type { AdminAlertKind } from "../shared/adminAlertKinds.js";
import type { LoggerFunction } from "../shared/logging.js";
import type { TextPerLanguage } from "../shared/language/botLanguage.js";
import axios from "axios";
import type { RunConcurrent } from "../shared/concurrencyPort.js";

import * as cheerio from "cheerio";
import Parser from "rss-parser";
import crypto from "crypto";
import type { SourceAnswer } from "./sourceActivity.js";
import type { CircuitBreakerStore } from "./updates/circuitBreakerStore.js";
import type { CurrencyCode, CurrencyConfig, PriceValue } from "../shared/currencyTypes.js";
import type { RuntimeEnv } from "../config/runtimeEnvTypes.js";

export interface SourceRuntimeDeps {
  env: RuntimeEnv;
  logger: LoggerFunction;
  getAbortSignal: () => AbortSignal | null;
  getCurrencyConfig: (code?: CurrencyCode | string | null) => CurrencyConfig;
  formatPrice: (value: PriceValue, currencyCode?: CurrencyCode | string | null) => string;
  runConcurrent: RunConcurrent;
  adminAlert: (kind: AdminAlertKind, title: TextPerLanguage, body: unknown, guildId?: string, subject?: string) => Promise<boolean>;
  SchemaDriftError: new (message: string, source?: string) => Error;
  circuitBreakerStore: CircuitBreakerStore;
  saveSourceAnswer: (answer: SourceAnswer) => Promise<void>;
}

export function createSourceRuntime(deps: SourceRuntimeDeps) {
  return {
    axios,
    cheerio,
    Parser,
    crypto,
    rssParser: new Parser(),
    ...deps
  };
}
