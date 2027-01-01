"use strict";

import type { ExactKeys, Proven } from "../../shared/dependencyKeyContract.js";
import { formatDuration, parseDuration } from "../../shared/durationText.js";
import { memberOf } from "../../shared/unknownValues.js";
import { tr } from "../../shared/language/botLanguage.js";
import { numberFrom, textFrom } from "../../shared/plainValues.js";

export interface AntiRaidThresholds {
  identicalMessages: number;
  identicalWindowMs: number;
  mentionCount: number;
  mentionWindowMs: number;
  inviteMessages: number;
  inviteWindowMs: number;
  linkMessages: number;
  linkWindowMs: number;
  coordinatedActors: number;
  coordinatedWindowMs: number;
  structureChanges: number;
  structureWindowMs: number;
  safetyPeriodMs: number;
  muteDurationMs: number;
  timeoutDurationMs: number;
  maxLockdownMs: number;
}

export const DEFAULT_ANTI_RAID_THRESHOLDS: AntiRaidThresholds = {
  identicalMessages: 3,
  identicalWindowMs: 8_000,
  mentionCount: 4,
  mentionWindowMs: 10_000,
  inviteMessages: 3,
  inviteWindowMs: 20_000,
  linkMessages: 4,
  linkWindowMs: 12_000,
  coordinatedActors: 2,
  coordinatedWindowMs: 15_000,
  structureChanges: 3,
  structureWindowMs: 20_000,
  safetyPeriodMs: 30 * 60_000,
  muteDurationMs: 24 * 3_600_000,
  timeoutDurationMs: 24 * 3_600_000,
  maxLockdownMs: 45 * 60_000
};

export function longestDetectionWindowMs(thresholds: AntiRaidThresholds): number {
  return Math.max(
    thresholds.identicalWindowMs,
    thresholds.mentionWindowMs,
    thresholds.inviteWindowMs,
    thresholds.linkWindowMs,
    thresholds.coordinatedWindowMs,
    thresholds.structureWindowMs
  );
}

type ThresholdBounds = Partial<Record<keyof AntiRaidThresholds, { min: number; max: number }>>;

const COUNT_BOUNDS: ThresholdBounds = {
  identicalMessages: { min: 2, max: 50 },
  mentionCount: { min: 2, max: 100 },
  inviteMessages: { min: 2, max: 50 },
  linkMessages: { min: 2, max: 50 },
  coordinatedActors: { min: 2, max: 50 },
  structureChanges: { min: 2, max: 50 }
};

const DURATION_BOUNDS: ThresholdBounds = {
  identicalWindowMs: { min: 1_000, max: 300_000 },
  mentionWindowMs: { min: 1_000, max: 300_000 },
  inviteWindowMs: { min: 1_000, max: 300_000 },
  linkWindowMs: { min: 1_000, max: 300_000 },
  coordinatedWindowMs: { min: 1_000, max: 300_000 },
  structureWindowMs: { min: 1_000, max: 300_000 },
  safetyPeriodMs: { min: 60_000, max: 24 * 3_600_000 },
  muteDurationMs: { min: 60_000, max: 30 * 24 * 3_600_000 },
  timeoutDurationMs: { min: 60_000, max: 28 * 24 * 3_600_000 },
  maxLockdownMs: { min: 60_000, max: 24 * 3_600_000 }
};

export const ANTI_RAID_THRESHOLD_KEYS = [
  "identicalMessages", "mentionCount", "inviteMessages", "linkMessages", "coordinatedActors", "structureChanges",
  "identicalWindowMs", "mentionWindowMs", "inviteWindowMs", "linkWindowMs", "coordinatedWindowMs", "structureWindowMs",
  "safetyPeriodMs", "muteDurationMs", "timeoutDurationMs", "maxLockdownMs"
] as const;

export type AntiRaidThresholdKeysComplete = Proven<ExactKeys<AntiRaidThresholds, typeof ANTI_RAID_THRESHOLD_KEYS>>;

export type ThresholdRejection = { key: string; reason: string };

export function applyThresholdOverrides(
  base: AntiRaidThresholds,
  overrides: Readonly<Record<string, unknown>>
): { thresholds: AntiRaidThresholds; rejected: ThresholdRejection[] } {
  const thresholds: AntiRaidThresholds = { ...base };
  const rejected: ThresholdRejection[] = [];

  for (const [name, value] of Object.entries(overrides)) {
    if (value === undefined || value === null) continue;
    const key = memberOf(ANTI_RAID_THRESHOLD_KEYS, name);

    const countBound = key ? COUNT_BOUNDS[key] : undefined;
    if (key && countBound) {
      const parsed = typeof value === "number" ? value : numberFrom(value);
      if (!Number.isInteger(parsed) || parsed < countBound.min || parsed > countBound.max) {
        rejected.push({ key, reason: tr`trebuie sa fie un numar intreg intre ${countBound.min} si ${countBound.max}` });
        continue;
      }
      thresholds[key] = parsed;
      continue;
    }

    const durationBound = key ? DURATION_BOUNDS[key] : undefined;
    if (!key || !durationBound) {
      rejected.push({ key: name, reason: tr`nu este un prag anti-raid cunoscut` });
      continue;
    }
    const parsed = typeof value === "number" ? value : parseDuration(textFrom(value));
    if (parsed === null || !Number.isFinite(parsed) || parsed < durationBound.min || parsed > durationBound.max) {
      rejected.push({
        key,
        reason: tr`trebuie sa fie o durata intre ${formatDuration(durationBound.min)} si ${formatDuration(durationBound.max)}`
      });
      continue;
    }
    thresholds[key] = parsed;
  }

  return { thresholds, rejected };
}

export function readThresholds(stored: Readonly<Record<string, unknown>> | null | undefined): AntiRaidThresholds {
  if (!stored) return { ...DEFAULT_ANTI_RAID_THRESHOLDS };
  return applyThresholdOverrides(DEFAULT_ANTI_RAID_THRESHOLDS, stored).thresholds;
}
