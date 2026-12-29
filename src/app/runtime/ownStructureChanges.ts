"use strict";

import type { StructureChangeKind } from "../../features/server-structure/serverStructureActions.js";

const REMEMBERED_MS = 10 * 60_000;
const MAX_REMEMBERED = 2_000;

const rememberedAt = new Map<string, number>();

function keyOf(kind: StructureChangeKind, resourceId: string): string {
  return `${kind}:${resourceId}`;
}

export function rememberOwnStructureChange(kind: StructureChangeKind, resourceId: string, at: number = Date.now()): void {
  rememberedAt.delete(keyOf(kind, resourceId));
  rememberedAt.set(keyOf(kind, resourceId), at);
  for (const [known, knownAt] of rememberedAt) {
    if (rememberedAt.size <= MAX_REMEMBERED && at - knownAt < REMEMBERED_MS) return;
    rememberedAt.delete(known);
  }
}

export function forgetOwnStructureChange(kind: StructureChangeKind, resourceId: string): void {
  rememberedAt.delete(keyOf(kind, resourceId));
}

export function isOwnStructureChange(kind: StructureChangeKind, resourceId: string, at: number = Date.now()): boolean {
  const known = rememberedAt.get(keyOf(kind, resourceId));
  return known !== undefined && at - known < REMEMBERED_MS;
}
