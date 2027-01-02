import type { StructureChangeKind } from "../../features/server-structure/serverStructureActions.js";
import type { ProtectedResourceSnapshot } from "../../features/resource-state/resourceState.js";

const MAX_DELETED_REMEMBERED = 2_000;

export interface ObservedResource {
  state: ProtectedResourceSnapshot;
  managed: boolean;
}

export interface ObservedStructureChanges {
  reviewing: (kind: StructureChangeKind, resourceId: string, resource: ObservedResource) => () => void;
  isBeingReviewed: (kind: StructureChangeKind, resourceId: string) => boolean;
  deleted: (resourceId: string) => ObservedResource | null;
}

export function createObservedStructureChanges(): ObservedStructureChanges {
  const inReview = new Set<string>();
  const deleted = new Map<string, ObservedResource>();
  const keyOf = (kind: StructureChangeKind, resourceId: string): string => `${kind}:${resourceId}`;

  return {
    reviewing(kind, resourceId, resource) {
      const key = keyOf(kind, resourceId);
      inReview.add(key);
      if (kind === "channelDelete" || kind === "roleDelete") {
        deleted.set(resourceId, resource);
        for (const oldest of deleted.keys()) {
          if (deleted.size <= MAX_DELETED_REMEMBERED) break;
          deleted.delete(oldest);
        }
      }
      return () => { inReview.delete(key); };
    },
    isBeingReviewed: (kind, resourceId) => inReview.has(keyOf(kind, resourceId)),
    deleted: resourceId => deleted.get(resourceId) ?? null
  };
}
