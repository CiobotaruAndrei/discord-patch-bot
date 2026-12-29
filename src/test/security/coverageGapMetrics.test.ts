import test from "node:test";
import assert from "node:assert/strict";

import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import { createMetrics } from "../../app/health/metrics.js";
import { countCoverageGap, normalizeCoverageGapLabel } from "../../features/threat-inspection/coverageGapMetrics.js";

test("formatele sunt normalizate ca sa fie etichete Prometheus valide", () => {
  assert.equal(normalizeCoverageGapLabel("CHM"), "chm");
  assert.equal(normalizeCoverageGapLabel("video ISO-BMFF"), "video_iso-bmff");
  assert.equal(normalizeCoverageGapLabel("  CAB  "), "cab");
  assert.equal(normalizeCoverageGapLabel("cod fara importuri rezolvabile"), "cod_fara_importuri_rezolvabile");
});

test("un format venit corupt sau exagerat de lung nu ajunge in metrici", () => {
  assert.equal(normalizeCoverageGapLabel(""), undefined);
  assert.equal(normalizeCoverageGapLabel("   "), undefined);
  assert.equal(normalizeCoverageGapLabel("!!!"), undefined, "fara caractere utile nu ramane nimic");
  assert.equal(normalizeCoverageGapLabel("x".repeat(40)), undefined, "o eticheta prea lunga e refuzata");
});

test("numarul de etichete distincte e plafonat, ca un expeditor sa nu poata umfla metricile", () => {
  const totals: Record<string, number> = {};
  for (let index = 0; index < 200; index += 1) countCoverageGap(totals, `format${index}`);
  assert.equal(Object.keys(totals).length, 64);
  countCoverageGap(totals, "format0");
  assert.equal(Object.keys(totals).length, 64, "un format deja cunoscut se numara si dupa plafon");
  assert.equal(totals.format0, 2);
});

test("un format numit ca o proprietate mostenita se numara de la zero", () => {
  const totals: Record<string, number> = {};
  countCoverageGap(totals, "constructor");
  assert.equal(totals.constructor, 1);
});

test("punctele oarbe de analiza se numara separat de formatele neinspectabile, pe metricile fiecarei instante", () => {
  const metrics = createMetrics();
  const { coverageGaps } = createMetricRecorders(metrics);
  coverageGaps.uninspectableFormat("CHM");
  coverageGaps.uninspectableFormat("CHM");
  coverageGaps.uninspectableFormat("HEIC");
  coverageGaps.analysisBlindSpot("cod fara importuri rezolvabile");
  assert.deepEqual(metrics.uninspectableFormats, { chm: 2, heic: 1 });
  assert.deepEqual(metrics.analysisBlindSpots, { cod_fara_importuri_rezolvabile: 1 });
  assert.deepEqual(createMetrics().uninspectableFormats, {});
});
