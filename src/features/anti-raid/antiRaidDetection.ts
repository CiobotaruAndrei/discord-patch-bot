"use strict";

import { discordInviteIn } from "../../shared/discordInvites.js";
import { fingerprintFor, parseFingerprint, parsedNearIdentical } from "./antiRaidFingerprint.js";

import { longestDetectionWindowMs, type AntiRaidThresholds } from "./antiRaidThresholds.js";
import { type DeferredText, msg, tr, translated } from "../../shared/language/botLanguage.js";

const SPAM_KINDS = ["identical", "mention", "invite", "link", "channel-structure", "role-structure"] as const;
type SpamKind = (typeof SPAM_KINDS)[number];

interface RaidSignal {
  actorId: string;
  bot: boolean;
  channelId: string | null;
  kind: SpamKind;
  fingerprint: string;
  weight: number;
  at: number;
}

export interface RaidDetectionVerdict {
  triggered: boolean;
  kinds: SpamKind[];
  actorIds: string[];
  channelIds: string[];
  coordinated: boolean;
  reason: string;
}

const KIND_LABELS: Record<SpamKind, DeferredText> = {
  identical: msg("mesaje identice sau aproape identice"),
  mention: msg("spam cu taguri"),
  invite: msg("spam cu servere, invitatii sau reclame"),
  link: msg("spam cu linkuri sau atasamente"),
  "channel-structure": msg("canale create ori sterse fara autorizatie"),
  "role-structure": msg("roluri create ori sterse fara autorizatie")
};

function windowFor(kind: SpamKind, thresholds: AntiRaidThresholds): { count: number; windowMs: number } {
  if (kind === "identical") return { count: thresholds.identicalMessages, windowMs: thresholds.identicalWindowMs };
  if (kind === "mention") return { count: thresholds.mentionCount, windowMs: thresholds.mentionWindowMs };
  if (kind === "invite") return { count: thresholds.inviteMessages, windowMs: thresholds.inviteWindowMs };
  if (kind === "link") return { count: thresholds.linkMessages, windowMs: thresholds.linkWindowMs };
  return { count: thresholds.structureChanges, windowMs: thresholds.structureWindowMs };
}

export function normalizeMessageText(text: string): string {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/<[@#&!:][^>]*>/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .slice(0, 200);
}

const LINK_PATTERN = /https?:\/\/\S+|\bwww\.\S+/i;

export interface MessageObservation {
  actorId: string;
  bot: boolean;
  channelId: string | null;
  content: string;
  mentionCount: number;
  attachmentCount: number;
  at: number;
}

export function signalsFromMessage(observation: MessageObservation): RaidSignal[] {
  const base = { actorId: observation.actorId, bot: observation.bot, channelId: observation.channelId, at: observation.at };
  const signals: RaidSignal[] = [];
  const normalized = normalizeMessageText(observation.content);

  if (normalized.length > 0) signals.push({ ...base, kind: "identical", fingerprint: fingerprintFor(normalized), weight: 1 });
  if (observation.mentionCount > 0) {
    signals.push({ ...base, kind: "mention", fingerprint: "mention", weight: observation.mentionCount });
  }
  if (discordInviteIn(observation.content)) signals.push({ ...base, kind: "invite", fingerprint: "invite", weight: 1 });
  if (LINK_PATTERN.test(observation.content) || observation.attachmentCount > 0) {
    signals.push({ ...base, kind: "link", fingerprint: "link", weight: 1 });
  }
  return signals;
}

export type StructureSurface = "channel" | "role";

export function structureSignal(
  actorId: string,
  bot: boolean,
  resourceId: string,
  at: number,
  surface: StructureSurface = "channel"
): RaidSignal {
  const kind: SpamKind = surface === "role" ? "role-structure" : "channel-structure";
  return { actorId, bot, channelId: null, kind, fingerprint: resourceId, weight: 1, at };
}

interface DetectorOptions {
  thresholds: AntiRaidThresholds;
  maxSignals?: number;
}

const DEFAULT_MAX_SIGNALS = 2_000;
export const MAX_CLUSTER_SCAN = 64;
const MIN_COORDINATED_SIGNALS = 2;
export const LATE_SIGNAL_MS = 15_000;

export function createRaidDetector(options: DetectorOptions) {
  const signals: RaidSignal[] = [];
  const maxSignals = options.maxSignals ?? DEFAULT_MAX_SIGNALS;
  const thresholds = options.thresholds;
  const longestWindowMs = longestDetectionWindowMs(thresholds);

  function prune(now: number): void {
    const cutoff = now - longestWindowMs - LATE_SIGNAL_MS;
    let removable = 0;
    while (removable < signals.length && signals[removable].at < cutoff) removable += 1;
    if (removable > 0) signals.splice(0, removable);
    if (signals.length > maxSignals) signals.splice(0, signals.length - maxSignals);
  }

  function clusterNearIdentical(actorSignals: readonly RaidSignal[], count: number): RaidSignal[] {
    const recent = actorSignals.length > MAX_CLUSTER_SCAN
      ? actorSignals.slice(actorSignals.length - MAX_CLUSTER_SCAN)
      : actorSignals;
    const parsed = recent.map(signal => parseFingerprint(signal.fingerprint));

    for (let anchor = 0; anchor < recent.length; anchor += 1) {
      let total = 0;
      const cluster: RaidSignal[] = [];
      for (let index = 0; index < recent.length; index += 1) {
        if (!parsedNearIdentical(parsed[anchor], parsed[index])) continue;
        cluster.push(recent[index]);
        total += recent[index].weight;
      }
      if (total >= count) return cluster;
    }
    return [];
  }

  function isWithin(signal: RaidSignal, now: number, windowMs: number): boolean {
    return signal.at <= now && now - signal.at <= windowMs;
  }

  function breaching(kind: SpamKind, now: number): RaidSignal[] {
    const { count, windowMs } = windowFor(kind, thresholds);
    const buckets = new Map<string, RaidSignal[]>();
    for (const signal of signals) {
      if (signal.kind !== kind || !isWithin(signal, now, windowMs)) continue;
      const bucket = buckets.get(signal.actorId);
      if (bucket) bucket.push(signal); else buckets.set(signal.actorId, [signal]);
    }
    return [...buckets.values()].flatMap(bucket => {
      if (kind === "identical") return clusterNearIdentical(bucket, count);
      return bucket.reduce((sum, signal) => sum + signal.weight, 0) >= count ? bucket : [];
    });
  }

  function evaluate(now: number): RaidDetectionVerdict {
    const kinds: SpamKind[] = [];
    const actorIds = new Set<string>();
    const channelIds = new Set<string>();

    for (const kind of SPAM_KINDS) {
      const bucket = breaching(kind, now);
      if (bucket.length === 0) continue;
      kinds.push(kind);
      for (const signal of bucket) {
        actorIds.add(signal.actorId);
        if (signal.channelId) channelIds.add(signal.channelId);
      }
    }

    if (kinds.length === 0) {
      return { triggered: false, kinds: [], actorIds: [], channelIds: [], coordinated: false, reason: "" };
    }

    const contributions = new Map<string, { count: number; weight: number }>();
    for (const signal of signals) {
      if (!kinds.includes(signal.kind) || !isWithin(signal, now, thresholds.coordinatedWindowMs)) continue;
      const current = contributions.get(signal.actorId) ?? { count: 0, weight: 0 };
      contributions.set(signal.actorId, { count: current.count + 1, weight: current.weight + signal.weight });
    }
    const coordinatedActors = new Set(actorIds);
    for (const [actorId, contribution] of contributions) {
      if (contribution.count >= MIN_COORDINATED_SIGNALS) coordinatedActors.add(actorId);
    }
    const coordinated = coordinatedActors.size >= thresholds.coordinatedActors;

    return {
      triggered: true,
      kinds,
      actorIds: [...coordinated ? coordinatedActors : actorIds].sort(),
      channelIds: [...channelIds].sort(),
      coordinated,
      reason: `${kinds.map(kind => translated(KIND_LABELS[kind])).join(", ")}${coordinated ? tr` (coordonat, ${coordinatedActors.size} participanti)` : ""}`
    };
  }

  function insert(signal: RaidSignal): void {
    signals.splice(signals.findLastIndex(known => known.at <= signal.at) + 1, 0, signal);
  }

  function laterMoments(batch: readonly RaidSignal[], now: number): number[] {
    const later = signals.filter(signal => signal.at > now && batch.some(observed =>
      observed.kind === signal.kind && isWithin(observed, signal.at, Math.max(windowFor(signal.kind, thresholds).windowMs, thresholds.coordinatedWindowMs))));
    return [...new Set(later.map(signal => signal.at))].reverse();
  }

  function observeAll(batch: readonly RaidSignal[], now: number): RaidDetectionVerdict {
    for (const signal of batch) insert(signal);
    prune(Math.max(now, signals.at(-1)?.at ?? now));
    for (const moment of laterMoments(batch, now)) {
      const verdict = evaluate(moment);
      if (batch.some(signal => verdict.actorIds.includes(signal.actorId))) return verdict;
    }
    return evaluate(now);
  }

  function observe(signal: RaidSignal): RaidDetectionVerdict {
    return observeAll([signal], signal.at);
  }

  function forgetActors(actorIds: readonly string[]): void {
    const kept = signals.filter(signal => !actorIds.includes(signal.actorId));
    if (kept.length < signals.length) signals.splice(0, signals.length, ...kept);
  }

  function reset(): void {
    signals.length = 0;
  }

  return { observe, observeAll, evaluate, forgetActors, reset, size: () => signals.length };
}

export type RaidDetector = ReturnType<typeof createRaidDetector>;
