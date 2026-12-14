import { jsonRecord, recordOf, textOf } from "../../shared/unknownValues.js";
import test from "node:test";
import assert from "node:assert/strict";

import fs from "fs";
import path from "path";

import { evaluateBenchmarkGuard, defaultGuardConfig, HOT_PATH_AREAS, collectGuardSamples } from "../../scripts/benchmarkGuard.js";
import type { GuardSample, GuardConfig, GuardBenchmarkDeps } from "../../scripts/benchmarkGuard.js";
import type { AreaBenchmarkResult, CpuBenchmarkResult, BenchmarkAreaKey } from "../../scripts/cpuBenchmark.js";
import type { InspectionBenchmarkResult } from "../../scripts/inspectionBenchmark.js";

const TIMED = { totalMs: 1, callsPerSecond: 1000 };

function inspectionResult(blockingReduction: number | null, rustAvailable = true): InspectionBenchmarkResult {
  const timing = { totalMs: 1, mainThreadBlockMs: 1, callsPerSecond: 1000 };
  return {
    iterations: 1,
    payloadBytes: 1024,
    rustAvailable,
    ts: timing,
    native: rustAvailable ? timing : null,
    latencySpeedup: rustAvailable ? 1 : null,
    blockingReduction,
    concurrentSpeedup: rustAvailable ? 3 : null,
    parityMismatches: []
  };
}

function cpuResult(speedup: number | null, rustAvailable = true): CpuBenchmarkResult {
  return { iterations: 1, callsPerIteration: 1, rustAvailable, ts: TIMED, native: rustAvailable ? TIMED : null, speedup };
}

function areaResult(key: BenchmarkAreaKey, speedup: number | null, parityOk = true, rustAvailable = true): AreaBenchmarkResult {
  return { key, area: "label-de-afisare-redenumit", rustAvailable, callsPerIteration: 1, ts: TIMED, native: rustAvailable ? TIMED : null, speedup, parityOk };
}

const CONFIG: GuardConfig = { failBelow: 0.85, warnBelow: { levenshtein: 1.4, dealHash: 1.2 }, requireNative: false };

function sample(overrides: Partial<GuardSample>): GuardSample {
  return { area: "levenshtein", rustAvailable: true, speedup: 1.9, parityOk: true, ...overrides };
}

test("evaluateBenchmarkGuard: Rust peste pragul asteptat -> fara esecuri/avertismente", () => {
  const out = evaluateBenchmarkGuard([
    sample({ area: "levenshtein", speedup: 1.9 }),
    sample({ area: "dealHash", speedup: 1.5 })
  ], CONFIG);
  assert.deepEqual(out.failures, []);
  assert.deepEqual(out.warnings, []);
  assert.deepEqual(out.skipped, []);
});

test("evaluateBenchmarkGuard: sub pragul asteptat dar inca mai rapid -> avertisment, fara esec", () => {
  const out = evaluateBenchmarkGuard([
    sample({ area: "levenshtein", speedup: 1.2 })
  ], CONFIG);
  assert.equal(out.failures.length, 0);
  assert.equal(out.warnings.length, 1);
  assert.match(out.warnings[0], /levenshtein/);
  assert.match(out.warnings[0], /sub pragul asteptat/);
});

test("evaluateBenchmarkGuard: Rust mai lent decat TS sub pragul de esec -> esec", () => {
  const out = evaluateBenchmarkGuard([
    sample({ area: "dealHash", speedup: 0.7 })
  ], CONFIG);
  assert.equal(out.failures.length, 1);
  assert.match(out.failures[0], /dealHash/);
  assert.match(out.failures[0], /sub pragul de esec/);
  assert.equal(out.warnings.length, 0);
});

test("evaluateBenchmarkGuard: paritate divergenta -> esec, indiferent de viteza", () => {
  const out = evaluateBenchmarkGuard([
    sample({ area: "levenshtein", speedup: 3.0, parityOk: false })
  ], CONFIG);
  assert.equal(out.failures.length, 1);
  assert.match(out.failures[0], /paritate/);
});

test("evaluateBenchmarkGuard: Rust indisponibil sau speedup null -> sarit, fara esec (CI-safe)", () => {
  const out = evaluateBenchmarkGuard([
    sample({ area: "levenshtein", rustAvailable: false, speedup: null }),
    sample({ area: "dealHash", rustAvailable: true, speedup: null })
  ], CONFIG);
  assert.equal(out.failures.length, 0);
  assert.equal(out.warnings.length, 0);
  assert.equal(out.skipped.length, 2);
});

test("evaluateBenchmarkGuard: requireNative=true -> Rust indisponibil devine esec (gate strict de CI)", () => {
  const strict: GuardConfig = { ...CONFIG, requireNative: true };
  const out = evaluateBenchmarkGuard([
    sample({ area: "levenshtein", rustAvailable: false, speedup: null })
  ], strict);
  assert.equal(out.failures.length, 1);
  assert.match(out.failures[0], /addon nativ indisponibil/);
  assert.match(out.failures[0], /BENCH_GUARD_REQUIRE_NATIVE/);
  assert.equal(out.skipped.length, 0);
});

test("evaluateBenchmarkGuard: exact la pragul de esec nu esueaza (strict mai mic)", () => {
  const out = evaluateBenchmarkGuard([
    sample({ area: "dealHash", speedup: 0.85 })
  ], CONFIG);
  assert.equal(out.failures.length, 0);
});

test("defaultGuardConfig: addon-ul nativ este obligatoriu implicit si permite doar opt-out explicit", () => {
  const prevFail = process.env.BENCH_HOTPATH_FAIL_RATIO;
  const prevReq = process.env.BENCH_GUARD_REQUIRE_NATIVE;
  delete process.env.BENCH_HOTPATH_FAIL_RATIO;
  delete process.env.BENCH_GUARD_REQUIRE_NATIVE;
  try {
    const base = defaultGuardConfig();
    assert.equal(base.failBelow, 0.85);
    assert.equal(base.warnBelow.levenshtein, 1.4);
    assert.equal(base.warnBelow.dealHash, 1.2);
    assert.equal(base.warnBelow.stableUpdateId, 1.2);
    assert.equal(base.warnBelow.rankListingCandidates, 1.1);
    assert.equal(base.warnBelow.extractAndRankListingCandidates, 1.1);
    assert.equal(base.warnBelow.chooseBestSteamMatch, 1.3);
    assert.equal(base.warnBelow.inspectUntrustedContent, 4);
    assert.equal(base.requireNative, true);

    process.env.BENCH_HOTPATH_FAIL_RATIO = "1";
    process.env.BENCH_GUARD_REQUIRE_NATIVE = "false";
    const optedOut = defaultGuardConfig();
    assert.equal(optedOut.failBelow, 1);
    assert.equal(optedOut.requireNative, false);

    process.env.BENCH_GUARD_REQUIRE_NATIVE = "true";
    assert.equal(defaultGuardConfig().requireNative, true);
  } finally {
    if (prevFail === undefined) delete process.env.BENCH_HOTPATH_FAIL_RATIO; else process.env.BENCH_HOTPATH_FAIL_RATIO = prevFail;
    if (prevReq === undefined) delete process.env.BENCH_GUARD_REQUIRE_NATIVE; else process.env.BENCH_GUARD_REQUIRE_NATIVE = prevReq;
  }
});

test("HOT_PATH_AREAS enumera doar functiile pe care BENCHMARKS.md le pastreaza in Rust", () => {
  assert.deepEqual([...HOT_PATH_AREAS], ["levenshtein", "dealHash", "stableUpdateId", "rankListingCandidates", "extractAndRankListingCandidates", "chooseBestSteamMatch", "inspectUntrustedContent"]);
});

test("collectGuardSamples: ruleaza fiecare benchmark exact `runs` ori (nu de 4/8) si pastreaza cel mai bun speedup per zona", async () => {
  let cpuCalls = 0;
  let areaCalls = 0;
  let parityCalls = 0;
  let inspectionCalls = 0;
  const inspectionBlocking = [6.2, 11.4, 8.1];
  const cpuSpeedups = [1.8, 2.5, 2.1];
  const dealHashSpeedups = [1.3, 1.6, 1.4];
  const stableUpdateIdSpeedups = [1.25, 1.5, 1.35];
  const listingSpeedups = [1.1, 1.2, 1.05];
  const deps: GuardBenchmarkDeps = {
    runCpuBenchmark: () => cpuResult(cpuSpeedups[cpuCalls++]),
    runAreaBenchmarks: () => {
      const i = areaCalls++;
      return [areaResult("dealHash", dealHashSpeedups[i]), areaResult("stableUpdateId", stableUpdateIdSpeedups[i]), areaResult("rankListingCandidates", listingSpeedups[i]), areaResult("dealPassesFilters", 1.0)];
    },
    levenshteinParityMismatches: () => { parityCalls++; return []; },
    runInspectionBenchmark: async () => inspectionResult(inspectionBlocking[inspectionCalls++])
  };

  const samples = await collectGuardSamples(3, deps);

  assert.equal(cpuCalls, 3, "runCpuBenchmark rulat exact de `runs` ori (nu 4: fara apel separat pentru rustAvailable)");
  assert.equal(areaCalls, 3, "runAreaBenchmarks rulat exact de `runs` ori (nu 8: ambele zone extrase din acelasi run)");
  assert.equal(parityCalls, 1, "paritatea levenshtein verificata o singura data");
  const byArea = Object.fromEntries(samples.map(s => [s.area, s]));
  assert.equal(byArea.levenshtein.speedup, 2.5, "cel mai bun speedup levenshtein din cele 3 runs");
  assert.equal(byArea.dealHash.speedup, 1.6, "cel mai bun speedup dealHash din cele 3 runs");
  assert.equal(byArea.stableUpdateId.speedup, 1.5, "cel mai bun speedup stableUpdateId din cele 3 runs");
  assert.equal(byArea.rankListingCandidates.speedup, 1.2, "cel mai bun speedup listing-rank din cele 3 runs");
  assert.equal(byArea.dealHash.parityOk, true);
  assert.equal(byArea.levenshtein.rustAvailable, true);
  assert.equal(inspectionCalls, 3, "runInspectionBenchmark rulat exact de `runs` ori");
  assert.equal(byArea.inspectUntrustedContent.speedup, 11.4, "zona de inspectie pastreaza cea mai buna reducere de blocare din cele 3 runs");
  assert.match(byArea.inspectUntrustedContent.metric ?? "", /blocarii event loop/, "zona de inspectie declara explicit ce metrica masoara (nu latenta secventiala)");
});

test("collectGuardSamples: o singura masuratoare null propaga null pe acea zona (Rust indisponibil)", async () => {
  const deps: GuardBenchmarkDeps = {
    runCpuBenchmark: () => cpuResult(null, false),
    runAreaBenchmarks: () => [areaResult("dealHash", null, true, false), areaResult("rankListingCandidates", 1.2)],
    levenshteinParityMismatches: () => [],
    runInspectionBenchmark: async () => inspectionResult(null, false)
  };

  const samples = await collectGuardSamples(2, deps);

  const byArea = Object.fromEntries(samples.map(s => [s.area, s]));
  assert.equal(byArea.levenshtein.speedup, null);
  assert.equal(byArea.levenshtein.rustAvailable, false, "rustAvailable preluat din primul run");
  assert.equal(byArea.dealHash.speedup, null, "speedup null intr-un run face null intreaga zona (propagare)");
  assert.equal(byArea.rankListingCandidates.speedup, 1.2);
  assert.equal(byArea.inspectUntrustedContent.speedup, null, "fara addon nativ zona de inspectie nu raporteaza reducere de blocare");
  assert.equal(byArea.inspectUntrustedContent.rustAvailable, false);
});

test("CI si package.json ruleaza guard-ul de benchmark", () => {
  const srcRoot = process.cwd();
  const repoRoot = path.resolve(srcRoot, "..");
  const ci = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");
  assert.match(ci, /npm run benchmark:guard:prebuilt/, "ci.yml ruleaza guard-ul dupa build, fara sa reconstruiasca");
  assert.match(ci, /BENCH_GUARD_REQUIRE_NATIVE: "true"/, "ci.yml cere nativul (gate strict, fara skip cand build-ul Rust a rulat inainte)");
  const scripts = recordOf(jsonRecord(fs.readFileSync(path.join(srcRoot, "package.json"), "utf8")).scripts);
  assert.equal(typeof scripts["benchmark:guard"], "string", "exista scriptul npm benchmark:guard");
  assert.match(textOf(scripts["benchmark:guard:prebuilt"]), /benchmarkGuard\.js/, "varianta prebuilt tine calea reala catre guard");
});
