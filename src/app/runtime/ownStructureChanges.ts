import type { StructureChangeKind } from "../../features/server-structure/serverStructureActions.js";

type OwnChangeKind = StructureChangeKind | "channelUpdate" | "roleUpdate";

const REMEMBERED_MS = 10 * 60_000;
const MAX_REMEMBERED = 2_000;

export interface OwnStructureChanges {
  remember(kind: OwnChangeKind, resourceId: string, at?: number): void;
  forget(kind: OwnChangeKind, resourceId: string): void;
  includes(kind: OwnChangeKind, resourceId: string, at?: number): boolean;
}

export function createOwnStructureChanges(): OwnStructureChanges {
  const rememberedAt = new Map<string, number>();
  const keyOf = (kind: OwnChangeKind, resourceId: string): string => `${kind}:${resourceId}`;

  return {
    remember(kind, resourceId, at = Date.now()) {
      rememberedAt.delete(keyOf(kind, resourceId));
      rememberedAt.set(keyOf(kind, resourceId), at);
      for (const [known, knownAt] of rememberedAt) {
        if (rememberedAt.size <= MAX_REMEMBERED && at - knownAt < REMEMBERED_MS) return;
        rememberedAt.delete(known);
      }
    },
    forget(kind, resourceId) {
      rememberedAt.delete(keyOf(kind, resourceId));
    },
    includes(kind, resourceId, at = Date.now()) {
      const known = rememberedAt.get(keyOf(kind, resourceId));
      return known !== undefined && at - known < REMEMBERED_MS;
    }
  };
}
