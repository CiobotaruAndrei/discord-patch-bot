"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import fs from "node:fs";
import path from "node:path";
import { callNativeAsync, loadNativeYaraRules, nativeYaraRuleset } from "../../native/nativeCalls.js";
import { recordNativeFallback } from "../../native/nativeFallbackMetrics.js";
import type { NativeYaraScanReport } from "../../native/nativeAddon.js";
import { errorMessage } from "../../shared/errors.js";

export interface YaraMatch {
  rule: string;
  namespace: string;
  tags: string[];
  severity: string;
  description: string;
}

export interface YaraScanReport {
  status: "scanned" | "unavailable" | "error";
  reason: string;
  rulesetId: string;
  matches: YaraMatch[];
  truncated: boolean;
}

export interface YaraRulesetInfo {
  rulesetId: string;
  ruleCount: number;
  loaded: boolean;
  available: boolean;
}

const YARA_SCAN_TIMEOUT_MS = 2_000;
const YARA_MAX_MATCHES = 16;
const YARA_MAX_RULESET_BYTES = 8 * 1024 * 1024;

function unavailable(reason: string): YaraScanReport {
  return { status: "unavailable", reason, rulesetId: "", matches: [], truncated: false };
}

function readBoundedFile(file: string, remaining: number): string {
  const handle = fs.openSync(file, "r");
  try {
    const stats = fs.fstatSync(handle);
    if (!stats.isFile()) throw new Error(`${file} nu este un fisier obisnuit`);
    if (stats.size > remaining) throw new Error(`setul de reguli depaseste ${YARA_MAX_RULESET_BYTES} bytes`);
    const buffer = Buffer.alloc(stats.size);
    let read = 0;
    while (read < stats.size) {
      const chunk = fs.readSync(handle, buffer, read, stats.size - read, read);
      if (chunk <= 0) break;
      read += chunk;
    }
    return buffer.subarray(0, read).toString("utf8");
  } finally {
    fs.closeSync(handle);
  }
}

function readRulesetSource(rulesPath: string): string {
  const resolved = path.resolve(rulesPath);
  let entries: string[];
  try {
    entries = fs.readdirSync(resolved);
  } catch {
    return readBoundedFile(resolved, YARA_MAX_RULESET_BYTES);
  }
  const ruleFiles = entries.filter(entry => entry.endsWith(".yar") || entry.endsWith(".yara")).sort();
  if (ruleFiles.length === 0) throw new Error(`directorul ${resolved} nu contine fisiere .yar sau .yara`);
  const parts: string[] = [];
  let used = 0;
  for (const entry of ruleFiles) {
    const body = readBoundedFile(path.join(resolved, entry), YARA_MAX_RULESET_BYTES - used);
    used += Buffer.byteLength(body, "utf8");
    parts.push(body);
  }
  return parts.join("\n");
}

export function loadYaraRuleset(
  rulesPath: string | undefined,
  logger: LoggerFunction
): YaraRulesetInfo {
  if (nativeYaraRuleset()?.available !== true) {
    logger("INFO", "YARA", "Motorul YARA nu este disponibil in acest build; scanarea pe reguli este dezactivata");
    return { rulesetId: "", ruleCount: 0, loaded: false, available: false };
  }
  if (!rulesPath) {
    logger("INFO", "YARA", "Niciun set de reguli YARA configurat (YARA_RULES_PATH); scanarea pe reguli este inactiva");
    return { rulesetId: "", ruleCount: 0, loaded: false, available: true };
  }
  try {
    const loaded = loadNativeYaraRules(readRulesetSource(rulesPath));
    if (!loaded) return { rulesetId: "", ruleCount: 0, loaded: false, available: true };
    logger("INFO", "YARA", "Set de reguli YARA incarcat", { rulesetId: loaded.rulesetId, ruleCount: loaded.ruleCount });
    return { rulesetId: loaded.rulesetId, ruleCount: loaded.ruleCount, loaded: true, available: true };
  } catch (error) {
    logger("ERROR", "YARA", "Setul de reguli YARA nu a putut fi incarcat; setul anterior ramane activ, scanarea nu se opreste", {
      rulesPath,
      detail: errorMessage(error)
    });
    const current = nativeYaraRuleset();
    return {
      rulesetId: current?.rulesetId ?? "",
      ruleCount: current?.ruleCount ?? 0,
      loaded: current?.loaded === true,
      available: true
    };
  }
}

function readScanReport(report: NativeYaraScanReport): YaraScanReport | null {
  if (report.status !== "scanned" && report.status !== "unavailable" && report.status !== "error") return null;
  return {
    status: report.status,
    reason: String(report.reason ?? ""),
    rulesetId: String(report.rulesetId ?? ""),
    matches: Array.isArray(report.matches)
      ? report.matches.map(match => ({
        rule: String(match.rule ?? ""),
        namespace: String(match.namespace ?? ""),
        tags: Array.isArray(match.tags) ? match.tags.map(tag => String(tag)) : [],
        severity: String(match.severity ?? ""),
        description: String(match.description ?? "")
      }))
      : [],
    truncated: report.truncated === true
  };
}

export async function scanWithYara(
  buffer: Buffer,
  timeoutMs: number = YARA_SCAN_TIMEOUT_MS,
  maxMatches: number = YARA_MAX_MATCHES
): Promise<YaraScanReport> {
  const scanned = await callNativeAsync("scanYara", addon => addon.scanYara?.(buffer, timeoutMs, maxMatches), readScanReport);
  if (scanned?.status === "error") recordNativeFallback("scanYara", new Error(scanned.reason));
  if (scanned) return scanned;
  return unavailable("scanarea YARA nu este disponibila sau a esuat; verdictul local ramane neschimbat");
}

export function yaraIndicators(report: YaraScanReport): string[] {
  if (report.status !== "scanned" || report.matches.length === 0) return [];
  const indicators = report.matches.map(match => {
    const label = match.description || match.rule;
    const severity = match.severity ? ` (severitate ${match.severity})` : "";
    return `regula YARA ${match.rule}${severity}: ${label}`;
  });
  if (report.truncated) indicators.push("numarul de potriviri YARA a depasit plafonul raportat");
  return [...new Set(indicators)];
}
