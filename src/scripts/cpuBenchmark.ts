import { pathToFileURL as __pathToFileURL } from "node:url";
"use strict";

import {
  getNativeFuzzy,
  isRustFuzzyAvailable,
  dealHashFallback,
  stableUpdateIdFallback,
  extractAndRankListingCandidatesFallback
} from "../native/fuzzy.js";
import type { NativeFuzzyModule } from "../native/fuzzyNativeBridge.js";
import type { DealInfo } from "../sources/sourceTypes.js";
import { strictEnvInt } from "./benchmarkEnv.js";

interface TimedResult {
  totalMs: number;
  callsPerSecond: number;
}

export type BenchmarkAreaKey = "dealHash" | "stableUpdateId" | "extractAndRankListingCandidates";

export interface AreaBenchmarkResult {
  key: BenchmarkAreaKey;
  area: string;
  rustAvailable: boolean;
  callsPerIteration: number;
  ts: TimedResult;
  native: TimedResult | null;
  speedup: number | null;
  parityOk: boolean;
}

function timeLoop(fn: () => void, iterations: number, callsPerIteration: number): TimedResult {
  const start = process.hrtime.bigint();
  for (let i = 0; i < iterations; i++) fn();
  const totalMs = Number(process.hrtime.bigint() - start) / 1e6;
  const totalCalls = iterations * callsPerIteration;
  return { totalMs, callsPerSecond: totalCalls / (totalMs / 1000) };
}

const CALIBRATION_PROBE_ITERATIONS = 64;
const CALIBRATION_MIN_ITERATIONS = 1_000;
const CALIBRATION_MAX_ITERATIONS = 5_000_000;

function warmUp(fn: () => void, warmupMs: number): void {
  if (warmupMs <= 0) return;
  const deadline = process.hrtime.bigint() + BigInt(Math.round(warmupMs * 1e6));
  do {
    for (let i = 0; i < CALIBRATION_PROBE_ITERATIONS; i++) fn();
  } while (process.hrtime.bigint() < deadline);
}

export function calibrateIterations(fn: () => void, budgetMs: number, warmupMs: number): number {
  warmUp(fn, warmupMs);
  let probe = CALIBRATION_PROBE_ITERATIONS;
  let elapsedMs = 0;
  while (probe <= CALIBRATION_MAX_ITERATIONS) {
    const start = process.hrtime.bigint();
    for (let i = 0; i < probe; i++) fn();
    elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
    if (elapsedMs >= 1) break;
    probe *= 8;
  }
  if (elapsedMs <= 0) return CALIBRATION_MAX_ITERATIONS;
  const scaled = Math.round((probe * budgetMs) / elapsedMs);
  return Math.min(CALIBRATION_MAX_ITERATIONS, Math.max(CALIBRATION_MIN_ITERATIONS, scaled));
}

function benchmarkBudgetMs(): number {
  return strictEnvInt("CPU_BENCH_BUDGET_MS", 250);
}

function benchmarkWarmupMs(): number {
  return strictEnvInt("CPU_BENCH_WARMUP_MS", 50);
}

const SAMPLE_DEALS: DealInfo[] = [
  { store: "Steam", steamAppID: 730, id: "steam_730", title: "Counter-Strike 2", salePrice: "0.00", normalPrice: "0.00", savings: 0 },
  { store: "Steam", steamAppID: 292030, id: "steam_292030", title: "The Witcher 3: Wild Hunt", salePrice: "9.99", normalPrice: "39.99", savings: 75 },
  { store: "Steam", steamAppID: 1086940, id: "steam_1086940", title: "Baldur's Gate 3", salePrice: "47.99", normalPrice: "59.99", savings: 20 },
  { store: "Epic Games", steamAppID: null, id: "epic_fortnite", title: "Fortnite", salePrice: "0.00", normalPrice: "0.00", savings: 0 },
  { store: "Epic Games", steamAppID: null, id: "epic_alan-wake-2", title: "Alan Wake 2", salePrice: "29.99", normalPrice: "49.99", savings: 40 },
  { store: "Steam", steamAppID: 1245620, id: "steam_1245620", title: "Elden Ring", salePrice: "41.99", normalPrice: "59.99", savings: 30 }
];

const SAMPLE_UPDATES: Array<[string, string]> = [
  ["Patch 1.2.0 - balance pass", "https://example.com/news/patch-1-2-0"],
  ["Hotfix: crash on startup", "https://example.com/news/hotfix-crash"],
  ["Season 3 update notes", "https://store.steampowered.com/news/app/730/view/123456"],
  ["Major content drop", "https://example.com/news/major-content-drop"],
  ["Weekly community update", "https://example.com/news/weekly-update-week-42"],
  ["The Witcher 3: next-gen patch", "https://example.com/news/witcher3-nextgen"]
];

const SAMPLE_LISTING_KEYWORDS = ["patch", "update", "hotfix"];
const SAMPLE_LISTING_CANDIDATES: Array<{ href: string; text: string; position: number }> = Array.from({ length: 40 }, (_, i) => ({
  href: `https://example.com/news/2024-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}/game-article-${i}-patch-notes`,
  text: i % 3 === 0 ? `Patch ${i} update hotfix notes` : `Community article number ${i}`,
  position: i
}));
const SAMPLE_LISTING_ANCHORS: Array<{ href: string; rawText: string }> = SAMPLE_LISTING_CANDIDATES.map((c, i) => ({
  href: c.href,
  rawText: i % 4 === 0 ? `  <b>${c.text}</b> &amp; more  ` : c.text
}));
const SAMPLE_LISTING_MAX = 3;
function dealHashNativeArgs(deal: DealInfo): [string, string, string, string, string, string, string] {
  return [
    String(deal.store),
    deal.steamAppID ? String(deal.steamAppID) : "",
    String(deal.id || ""),
    String(deal.title || ""),
    String(deal.salePrice ?? ""),
    String(deal.normalPrice ?? ""),
    String(deal.savings ?? "")
  ];
}

type NativeFns = NativeFuzzyModule;

interface AreaSpec {
  key: BenchmarkAreaKey;
  area: string;
  callsPerIteration: number;
  ts: () => void;
  native: ((n: NativeFns) => void) | null;
  parityOk: (n: NativeFns) => boolean;
}

function buildAreaSpecs(native: NativeFns | null): AreaSpec[] {
  const specs: AreaSpec[] = [];

  specs.push({
    key: "dealHash",
    area: "hashing (dealHash)",
    callsPerIteration: SAMPLE_DEALS.length,
    ts: () => { for (const deal of SAMPLE_DEALS) dealHashFallback(deal); },
    native: native && (native.dealHash || native.deal_hash)
      ? (n: NativeFns) => {
          const fn = n.dealHash || n.deal_hash;
          if (!fn) return;
          for (const deal of SAMPLE_DEALS) fn(...dealHashNativeArgs(deal));
        }
      : null,
    parityOk: (n: NativeFns) => {
      const fn = n.dealHash || n.deal_hash;
      if (!fn) return true;
      return SAMPLE_DEALS.every(deal => fn(...dealHashNativeArgs(deal)) === dealHashFallback(deal));
    }
  });

  specs.push({
    key: "stableUpdateId",
    area: "hashing (stableUpdateId)",
    callsPerIteration: SAMPLE_UPDATES.length,
    ts: () => { for (const [title, link] of SAMPLE_UPDATES) stableUpdateIdFallback(title, link); },
    native: native && (native.stableUpdateId || native.stable_update_id)
      ? (n: NativeFns) => {
          const fn = n.stableUpdateId || n.stable_update_id;
          if (!fn) return;
          for (const [title, link] of SAMPLE_UPDATES) fn(title, link);
        }
      : null,
    parityOk: (n: NativeFns) => {
      const fn = n.stableUpdateId || n.stable_update_id;
      if (!fn) return true;
      return SAMPLE_UPDATES.every(([title, link]) => fn(title, link) === stableUpdateIdFallback(title, link));
    }
  });

  const anchorsPayload = () => SAMPLE_LISTING_ANCHORS.map(a => ({ href: a.href, rawText: a.rawText }));
  specs.push({
    key: "extractAndRankListingCandidates",
    area: "listing-batch (extractAndRankListingCandidates)",
    callsPerIteration: 1,
    ts: () => { extractAndRankListingCandidatesFallback(SAMPLE_LISTING_ANCHORS, SAMPLE_LISTING_KEYWORDS, SAMPLE_LISTING_MAX); },
    native: native && (native.extractAndRankListingCandidates || native.extract_and_rank_listing_candidates)
      ? (n: NativeFns) => {
          const fn = n.extractAndRankListingCandidates || n.extract_and_rank_listing_candidates;
          if (!fn) return;
          fn(anchorsPayload(), SAMPLE_LISTING_KEYWORDS, SAMPLE_LISTING_MAX);
        }
      : null,
    parityOk: (n: NativeFns) => {
      const fn = n.extractAndRankListingCandidates || n.extract_and_rank_listing_candidates;
      if (!fn) return true;
      const nativeResult = fn(anchorsPayload(), SAMPLE_LISTING_KEYWORDS, SAMPLE_LISTING_MAX);
      const tsResult = extractAndRankListingCandidatesFallback(SAMPLE_LISTING_ANCHORS, SAMPLE_LISTING_KEYWORDS, SAMPLE_LISTING_MAX);
      return JSON.stringify(nativeResult) === JSON.stringify(tsResult);
    }
  });

  return specs;
}

export function runAreaBenchmarks(
  iterations = strictEnvInt("CPU_BENCH_ITER", 0),
  keys?: readonly BenchmarkAreaKey[]
): AreaBenchmarkResult[] {
  const native = getNativeFuzzy();
  const rustAvailable = isRustFuzzyAvailable();
  const budgetMs = benchmarkBudgetMs();
  const warmupMs = benchmarkWarmupMs();
  const specs = buildAreaSpecs(native).filter(spec => keys === undefined || keys.includes(spec.key));
  return specs.map(spec => {
    const resolved = iterations > 0 ? iterations : calibrateIterations(spec.ts, budgetMs, warmupMs);
    const nativeFn = spec.native;
    if (native && nativeFn) warmUp(() => nativeFn(native), warmupMs);
    const ts = timeLoop(spec.ts, resolved, spec.callsPerIteration);
    const nativeTimed = native && nativeFn
      ? timeLoop(() => nativeFn(native), resolved, spec.callsPerIteration)
      : null;
    return {
      key: spec.key,
      area: spec.area,
      rustAvailable,
      callsPerIteration: spec.callsPerIteration,
      ts,
      native: nativeTimed,
      speedup: nativeTimed ? ts.totalMs / nativeTimed.totalMs : null,
      parityOk: native ? spec.parityOk(native) : true
    };
  });
}

if (process.argv[1] !== undefined && __pathToFileURL(process.argv[1]).href === import.meta.url) {
  const fmt = (n: number) => Math.round(n).toLocaleString("en-US");
  console.log("CPU benchmark per zona (TS vs Rust):");
  for (const area of runAreaBenchmarks()) {
    if (area.native) {
      console.log(`- ${area.area}: TS ${fmt(area.ts.callsPerSecond)} ap/s vs Rust ${fmt(area.native.callsPerSecond)} ap/s -> ${area.speedup ? area.speedup.toFixed(2) : "-"}x, paritate ${area.parityOk ? "OK" : "DIFERENTE"}`);
    } else {
      console.log(`- ${area.area}: Rust indisponibil, TS ${fmt(area.ts.callsPerSecond)} ap/s`);
    }
  }
}

export {};
