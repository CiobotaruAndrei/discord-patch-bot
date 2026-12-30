import { pathToFileURL as __pathToFileURL } from "node:url";
"use strict";

import { runAreaBenchmarks, type BenchmarkAreaKey } from "./cpuBenchmark.js";
import { runInspectionBenchmark } from "./inspectionBenchmark.js";
import { strictEnvFloat, strictEnvInt } from "./benchmarkEnv.js";

export interface GuardSample {
  area: string;
  rustAvailable: boolean;
  speedup: number | null;
  parityOk: boolean;
  metric?: string;
}

export interface GuardConfig {
  failBelow: number;
  warnBelow: Record<string, number>;
  requireNative: boolean;
}

export interface GuardOutcome {
  failures: string[];
  warnings: string[];
  skipped: string[];
}
export function defaultGuardConfig(): GuardConfig {
  return {
    failBelow: strictEnvFloat("BENCH_HOTPATH_FAIL_RATIO", 0.85),
    warnBelow: {
      dealHash: strictEnvFloat("BENCH_DEALHASH_WARN_RATIO", 1.2),
      stableUpdateId: strictEnvFloat("BENCH_STABLEUPDATE_WARN_RATIO", 1.2),
      extractAndRankListingCandidates: strictEnvFloat("BENCH_LISTINGBATCH_WARN_RATIO", 1.1),
      inspectUntrustedContent: strictEnvFloat("BENCH_INSPECTION_WARN_RATIO", 4)
    },
    requireNative: process.env.BENCH_GUARD_REQUIRE_NATIVE !== "false"
  };
}

export function evaluateBenchmarkGuard(samples: GuardSample[], config: GuardConfig): GuardOutcome {
  const failures: string[] = [];
  const warnings: string[] = [];
  const skipped: string[] = [];
  for (const sample of samples) {
    if (!sample.rustAvailable || sample.speedup === null) {
      if (config.requireNative) {
        failures.push(`${sample.area}: addon nativ indisponibil; benchmark guard cere implicit addon-ul, iar BENCH_GUARD_REQUIRE_NATIVE=false este singurul opt-out acceptat`);
      } else {
        skipped.push(`${sample.area}: Rust indisponibil, guard de viteza sarit`);
      }
      continue;
    }
    if (!sample.parityOk) {
      failures.push(`${sample.area}: paritate native != TS (rezultate divergente) — bug de corectitudine, nu de viteza`);
      continue;
    }
    if (sample.speedup < config.failBelow) {
      failures.push(`${sample.area}: Rust ${sample.speedup.toFixed(2)}x sub pragul de esec ${config.failBelow.toFixed(2)}x — Rust e mai lent decat TS pe un hot-path pe care BENCHMARKS.md il pastreaza in Rust (regula 6/14): muta-l in TS sau investigheaza regresia`);
      continue;
    }
    const warnBelow = config.warnBelow[sample.area];
    if (typeof warnBelow === "number" && sample.speedup < warnBelow) {
      warnings.push(`${sample.area}: Rust ${sample.speedup.toFixed(2)}x sub pragul asteptat ${warnBelow.toFixed(2)}x din BENCHMARKS.md — avantajul Rust se erodeaza, verifica daca mai merita`);
    }
  }
  return { failures, warnings, skipped };
}

function bestOf(values: Array<number | null>): number | null {
  let best: number | null = null;
  for (const value of values) {
    if (value === null) return null;
    if (best === null || value > best) best = value;
  }
  return best;
}

export interface GuardBenchmarkDeps {
  runAreaBenchmarks: typeof runAreaBenchmarks;
  runInspectionBenchmark: typeof runInspectionBenchmark;
}

const GUARDED_AREA_KEYS = [
  "dealHash",
  "stableUpdateId",
  "extractAndRankListingCandidates"
] as const satisfies readonly BenchmarkAreaKey[];

const defaultBenchmarkDeps: GuardBenchmarkDeps = { runAreaBenchmarks, runInspectionBenchmark };

export async function collectGuardSamples(
  runs = strictEnvInt("BENCH_GUARD_RUNS", 3),
  deps: GuardBenchmarkDeps = defaultBenchmarkDeps
): Promise<GuardSample[]> {
  const totalRuns = Math.max(1, runs);

  const areaRuns = Array.from({ length: totalRuns }, () => deps.runAreaBenchmarks(undefined, GUARDED_AREA_KEYS));
  const areaSamples = GUARDED_AREA_KEYS.map((key): GuardSample => {
    const measured = areaRuns.map(areas => areas.find(area => area.key === key));
    return {
      area: key,
      rustAvailable: measured[0]?.rustAvailable ?? false,
      speedup: bestOf(measured.map(area => area?.speedup ?? null)),
      parityOk: measured.every(area => area?.parityOk ?? true)
    };
  });

  const inspectionValues: Array<number | null> = [];
  let inspectionRustAvailable = false;
  let inspectionParityOk = true;
  for (let i = 0; i < totalRuns; i++) {
    const inspection = await deps.runInspectionBenchmark();
    if (i === 0) inspectionRustAvailable = inspection.rustAvailable;
    if (inspection.parityMismatches.length > 0) inspectionParityOk = false;
    inspectionValues.push(inspection.blockingReduction);
  }

  return [
    ...areaSamples,
    {
      area: "inspectUntrustedContent",
      rustAvailable: inspectionRustAvailable,
      speedup: bestOf(inspectionValues),
      parityOk: inspectionParityOk,
      metric: "reducerea blocarii event loop-ului (TS sincron / Rust AsyncTask)"
    }
  ];
}

if (process.argv[1] !== undefined && __pathToFileURL(process.argv[1]).href === import.meta.url) {
  const config = defaultGuardConfig();
  const samples = await collectGuardSamples();
  const outcome = evaluateBenchmarkGuard(samples, config);

  console.log("Benchmark hot-path guard (BENCHMARKS.md):");
  for (const sample of samples) {
    const speed = sample.speedup === null ? "n/a" : `${sample.speedup.toFixed(2)}x`;
    const metric = sample.metric ? ` [${sample.metric}]` : "";
    console.log(`- ${sample.area}: Rust vs TS ${speed}${metric}, paritate ${sample.parityOk ? "OK" : "DIFERENTE"}, rust ${sample.rustAvailable ? "disponibil" : "indisponibil"}`);
  }
  for (const skip of outcome.skipped) console.log(`[skip] ${skip}`);
  for (const warn of outcome.warnings) console.log(`::warning::[benchmark-guard] ${warn}`);
  for (const fail of outcome.failures) console.error(`::error::[benchmark-guard] ${fail}`);

  if (outcome.failures.length) {
    console.error(`Benchmark guard: ${outcome.failures.length} regresie(i) pe hot-path. Vezi BENCHMARKS.md.`);
    process.exit(1);
  }
  console.log(`Benchmark guard OK (${outcome.warnings.length} avertisment(e), ${outcome.skipped.length} sarit(e)).`);
}

export {};
