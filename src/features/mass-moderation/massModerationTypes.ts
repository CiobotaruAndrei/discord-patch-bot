"use strict";

import { busiestWindow } from "../../shared/busiestWindow.js";
import { tr } from "../../shared/language/botLanguage.js";

export const MASS_MODERATION_WINDOW_MS = 5 * 60 * 1000;
const LATE_AUTHOR_MS = 60_000;
const MASS_MODERATION_DISTINCT_LIMIT = 3;

export const MASS_MODERATION_ACTIONS = ["ban", "kick"] as const;

export type MassModerationAction = (typeof MASS_MODERATION_ACTIONS)[number];

export interface MassModerationEvent {
  auditId: string;
  targetId: string;
  action: MassModerationAction;
  at: Date;
}

export interface MassModerationWindow {
  _id: string;
  guildId: string;
  actorId: string;
  events: MassModerationEvent[];
  sanctionedAt: Date | null;
}

export function stillCounted(events: readonly MassModerationEvent[], at: Date): MassModerationEvent[] {
  const newest = Math.max(at.getTime(), ...events.map(event => event.at.getTime()));
  return events.filter(event => event.at.getTime() > newest - MASS_MODERATION_WINDOW_MS - LATE_AUTHOR_MS);
}

export function eventsAround(events: readonly MassModerationEvent[], at: Date): MassModerationEvent[] {
  return busiestWindow(events, at, MASS_MODERATION_WINDOW_MS, counted => distinctTargets(counted).length);
}

export function distinctTargets(events: readonly MassModerationEvent[]): string[] {
  return [...new Set(events.map(event => event.targetId))].sort();
}

export function breachesThreshold(events: readonly MassModerationEvent[]): boolean {
  return distinctTargets(events).length >= MASS_MODERATION_DISTINCT_LIMIT;
}

export interface ApprovalSlice {
  action: MassModerationAction;
  targets: string[];
}

export function approvalSlices(events: readonly MassModerationEvent[]): ApprovalSlice[] {
  const byAction = new Map<MassModerationAction, Set<string>>();
  for (const event of events) {
    const targets = byAction.get(event.action) ?? new Set<string>();
    targets.add(event.targetId);
    byAction.set(event.action, targets);
  }
  return [...byAction.entries()]
    .map(([action, targets]) => ({ action, targets: [...targets].sort() }))
    .sort((left, right) => left.action.localeCompare(right.action));
}

export function describeSlices(slices: readonly ApprovalSlice[]): string {
  return slices.map(slice => `${slice.action} x${slice.targets.length}`).join(", ");
}

export function describeWindow(events: readonly MassModerationEvent[]): string {
  const targets = distinctTargets(events);
  const bans = events.filter(event => event.action === "ban").length;
  const kicks = events.length - bans;
  const parts: string[] = [];
  if (bans > 0) parts.push(tr`${bans} ban-uri`);
  if (kicks > 0) parts.push(tr`${kicks} kick-uri`);
  return tr`${parts.join(tr` si `)} asupra a ${targets.length} persoane distincte in ultimele 5 minute`;
}
