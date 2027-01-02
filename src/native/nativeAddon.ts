import { createRequire as __createRequire } from "node:module";
const require = __createRequire(import.meta.url);
import { fileURLToPath as __fileURLToPath } from "node:url";
import { dirname as __pathDirname } from "node:path";
const __filename = __fileURLToPath(import.meta.url);
const __dirname = __pathDirname(__filename);
import fs from "fs";
import path from "path";
import { errorMessage } from "../shared/errors.js";

export interface NativeAddon {
  stableUpdateId?: (title: string, link: string) => string;
  dealHash?: (store: string, steamAppId: string, id: string, title: string, salePrice: string, normalPrice: string, savings: string) => string;
  cleanText?: (text: string) => string;
  extractAndRankListingCandidates?: (anchors: Array<{ href: string; rawText: string }>, keywords: string[], maxResults: number) => Array<{ href: string; text: string }>;
  inspectMagic?: (bytes: Buffer, filename: string, declaredMime: string) => NativeMagicReport;
  scanYara?: (bytes: Buffer, timeoutMs: number, maxMatches: number) => Promise<NativeYaraScanReport>;
  loadYaraRules?: (source: string) => NativeYaraRulesetInfo;
  yaraRulesetInfo?: () => NativeYaraRulesetInfo;
  analyzeUrlHost?: (host: string, brands: NativeBrandIdentity[]) => NativeUrlIdentityReport;
  inspectUntrustedContent?: (input: NativeInspectionInput) => Promise<NativeInspectionReport>;
}

export interface NativeBrandIdentity {
  name: string;
  labels: string[];
  domains: string[];
}

export interface NativeUrlIdentityReport {
  hostUnicode: string;
  hostPunycode: string;
  registrableDomain: string;
  publicSuffix: string;
  skeleton: string;
  scripts: string;
  restrictionLevel: string;
  brandMatch: string;
  brandFindings: string[];
  indicators: string[];
  unicodeVersion: string;
}

export interface NativeMagicReport {
  mime: string;
  description: string;
  encoding: string;
  kind: string;
  extensionMime: string;
  declaredMime: string;
  mismatchFlags: number;
}

export interface NativeYaraMatch {
  rule: string;
  namespace: string;
  tags: string[];
  severity: string;
  description: string;
}

export interface NativeYaraScanReport {
  status: string;
  reason: string;
  rulesetId: string;
  matches: NativeYaraMatch[];
  truncated: boolean;
}

export interface NativeYaraRulesetInfo {
  rulesetId: string;
  ruleCount: number;
  loaded: boolean;
  available: boolean;
}

interface NativeInspectionInput {
  bytes: Buffer;
  filename: string;
  mime: string;
  mode: string;
  maxDepth: number;
  maxEntries: number;
  maxExpandedBytes: number;
  maxCompressionRatio: number;
  timeoutMs: number;
}

export interface NativeInspectionReport {
  status: string;
  indicators: string[];
  reason: string;
  entriesInspected: number;
  expandedBytes: number;
  elapsedMs: number;
  uninspectableFormat?: string;
  analysisBlindSpots?: string[];
}

let nativeModule: NativeAddon | null | undefined;
const NATIVE_LOAD_FAILURES: Array<{ file: string; error: string }> = [];

const CRITICAL_NATIVE_HASH_EXPORTS = ["stableUpdateId", "dealHash"] as const;

function isNativeModule(value: unknown): value is NativeAddon {
  return typeof value === "object" && value !== null;
}

export function missingCriticalNativeExports(mod: NativeAddon): string[] {
  return CRITICAL_NATIVE_HASH_EXPORTS.filter(name => typeof mod[name] !== "function");
}

export function loadNativeAddon(): NativeAddon | null {
  if (nativeModule !== undefined) return nativeModule;

  const searchDirs = [
    path.resolve(__dirname, "..", "..", "native"),
    path.resolve(__dirname)
  ];

  for (const dir of searchDirs) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir)
      .filter(file => file.startsWith("discord_patch_bot_core") && file.endsWith(".node"))
      .sort();
    for (const file of files) {
      try {
        const loaded: unknown = require(path.join(dir, file));
        if (isNativeModule(loaded)) {
          const missingCritical = missingCriticalNativeExports(loaded);
          if (missingCritical.length === 0) {
            nativeModule = loaded;
            return nativeModule;
          }
          NATIVE_LOAD_FAILURES.push({
            file: path.join(dir, file),
            error: `addon loaded but missing critical hash exports: ${missingCritical.join(", ")} (stale/partial build — hash-urile de dedupe ar diverge fata de Rust -> spam de notificari seen)`
          });
          continue;
        }
        NATIVE_LOAD_FAILURES.push({
          file: path.join(dir, file),
          error: "addon loaded but it is not a module object (probably stale build)"
        });
      } catch (err) {
        NATIVE_LOAD_FAILURES.push({
          file: path.join(dir, file),
          error: errorMessage(err)
        });
      }
    }
  }

  const failureDetail = NATIVE_LOAD_FAILURES.length
    ? JSON.stringify(NATIVE_LOAD_FAILURES)
    : `addon negasit in: ${searchDirs.join(", ")}`;

  if (!nativeFallbackAllowed()) {
    throw new Error(
      `[NATIVE] Addon-ul Rust este obligatoriu in productie dar nu a putut fi incarcat (${failureDetail}). `
      + "Fallback-ul TypeScript poate produce hash-uri divergente (dealHash / stableUpdateId) fata de o instanta Rust anterioara, "
      + "deci spam masiv de notificari `seen`. Re-build cu `npm run build:rust`, sau seteaza ALLOW_NATIVE_FALLBACK=true ca sa permiti explicit fallback-ul."
    );
  }

  nativeModule = null;
  if (NATIVE_LOAD_FAILURES.length) {
    console.error(
      "[NATIVE] Rust addon nu a putut fi incarcat — folosesc fallback TypeScript.",
      "Risc: hash-urile dealHash / stableUpdateId pot diverge fata de cele stocate de o instanta Rust anterioara,",
      "ceea ce poate cauza mass-spam de notificari `seen` la prima cerere cron.",
      "Detalii:",
      NATIVE_LOAD_FAILURES
    );
  } else {
    console.error(
      "[NATIVE] Rust addon `discord_patch_bot_core*.node` nu a fost gasit in search dirs.",
      searchDirs,
      "Folosesc fallback TypeScript. Re-build cu `npm run build:rust` daca esti in productie."
    );
  }
  return nativeModule;
}

export function nativeFallbackAllowed(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  allowFlag: string | undefined = process.env.ALLOW_NATIVE_FALLBACK
): boolean {
  return nodeEnv !== "production" || allowFlag === "true";
}

export function isNativeAddonAvailable(): boolean {
  return loadNativeAddon() !== null;
}
