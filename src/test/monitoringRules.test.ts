import test from "node:test";
import { listOf } from "../shared/unknownValues.js";
import { valueAt } from "./recordedValuePath.js";
import { readJsonFile } from "./packageJsonTestKit.js";
import assert from "node:assert/strict";

import fs from "fs";
import path from "path";
import { itemAt } from "./itemAt.js";
import { describeValue } from "../shared/plainValues.js";

const srcRoot = process.cwd();
const repoRoot = path.resolve(srcRoot, "..");
const alertsPath = path.join(repoRoot, "monitoring", "prometheus-alerts.yml");
const dashboardPath = path.join(repoRoot, "monitoring", "grafana-dashboard.json");
const metricsRegistryPath = path.join(srcRoot, "app", "health", "metricsRegistry.ts");

function emittedMetricNames(): Set<string> {
  const text = fs.readFileSync(metricsRegistryPath, "utf8");
  const names = new Set<string>();
  const re = /pushMetric\(lines, seenMetricNames, "([a-z_0-9]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) names.add(itemAt(m, 1));
  for (const [, histogram] of text.matchAll(/pushDurations\(lines, "([a-z_0-9]+)"/g)) {
    for (const suffix of ["", "_bucket", "_sum", "_count"]) names.add(`${describeValue(histogram)}${suffix}`);
  }
  return names;
}

function referencedBotMetrics(text: string): string[] {
  return Array.from(new Set(text.match(/bot_[a-z_0-9]+/g) || []));
}

test("monitoring: fisierele de alerte si dashboard exista", () => {
  assert.ok(fs.existsSync(alertsPath), "prometheus-alerts.yml exista");
  assert.ok(fs.existsSync(dashboardPath), "grafana-dashboard.json exista");
});

test("monitoring: dashboard-ul Grafana e JSON valid cu panouri", () => {
  const dash = readJsonFile(dashboardPath);
  assert.equal(typeof valueAt(dash, "title"), "string");
  assert.ok(listOf(valueAt(dash, "panels")).length > 0, "are panouri");
});

test("monitoring: alertele Prometheus refera doar metrici emise de httpServer", () => {
  const valid = emittedMetricNames();
  assert.ok(valid.has("bot_outbox_queue_depth"), "sanity: setul de metrici emise e populat");
  const text = fs.readFileSync(alertsPath, "utf8");
  for (const metric of referencedBotMetrics(text)) {
    assert.ok(valid.has(metric), `alerta refera o metrica inexistenta la /metrics: ${metric}`);
  }
});

test("monitoring: dashboard-ul refera doar metrici emise de httpServer", () => {
  const valid = emittedMetricNames();
  const text = fs.readFileSync(dashboardPath, "utf8");
  for (const metric of referencedBotMetrics(text)) {
    assert.ok(valid.has(metric), `dashboard-ul refera o metrica inexistenta la /metrics: ${metric}`);
  }
});

test("monitoring: exista alertele cheie cerute (queue depth, mark-sent, recovery-verify, lock)", () => {
  const text = fs.readFileSync(alertsPath, "utf8");
  for (const alertName of ["OutboxQueueDepthHigh", "OutboxMarkSentFailures", "OutboxRecoveryVerifyFailures", "OutboxLockAcquireFailures"]) {
    assert.ok(text.includes(`alert: ${alertName}`), `lipseste alerta ${alertName}`);
  }
});

test("monitoring: crash-urile, timeout-urile, fallback-urile si motorul antivirus au alerte (PDF regen #4)", () => {
  const text = fs.readFileSync(alertsPath, "utf8");
  for (const alertName of ["NativeFallbackActive", "NativeInspectorTimeouts", "NativeInspectorRestartsHigh", "ThreatEngineFailures", "ThreatEngineSilent"]) {
    assert.ok(text.includes(`alert: ${alertName}`), `lipseste alerta ${alertName}`);
  }
});

test("monitoring: versiunile motorului antivirus sunt expuse cu label-uri la /metrics", () => {
  const registry = fs.readFileSync(metricsRegistryPath, "utf8");
  assert.match(registry, /bot_threat_engine_info/, "info-metrica de versiuni exista");
  assert.match(registry, /engine_version/, "labelul engine_version exista");
  assert.match(registry, /database_version/, "labelul database_version exista");
});
