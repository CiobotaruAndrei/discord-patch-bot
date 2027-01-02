import type { StructureChangeKind } from "../../features/server-structure/serverStructureActions.js";
import type { ProtectedResourceSnapshot } from "../../features/resource-state/resourceState.js";
import { timeNow } from "../../shared/clock.js";

const REMEMBERED_MS = 10 * 60_000;
const MAX_REMEMBERED = 2_000;
const LEFT_WITH_CATEGORY_MS = 5_000;

export interface OwnStructureChanges {
  remember: (kind: StructureChangeKind, resourceId: string, at?: number) => void;
  forget: (kind: StructureChangeKind, resourceId: string) => void;
  includes: (kind: StructureChangeKind, resourceId: string, at?: number) => boolean;
  rememberRestored: (resourceId: string, state: ProtectedResourceSnapshot, at?: number) => void;
  restoredState: (resourceId: string, at?: number) => ProtectedResourceSnapshot | null;
  rememberLeftCategory: (channelId: string, categoryId: string, at?: number) => void;
  leftWithCategory: (categoryId: string, at: number) => string[];
}

function recentMemory<Value>() {
  const entries = new Map<string, { value: Value; at: number }>();
  return {
    set(key: string, value: Value, at: number): void {
      entries.delete(key);
      entries.set(key, { value, at });
      for (const [known, entry] of entries) {
        if (entries.size <= MAX_REMEMBERED && at - entry.at < REMEMBERED_MS) return;
        entries.delete(known);
      }
    },
    get(key: string, at: number): Value | null {
      const entry = entries.get(key);
      return entry && at - entry.at < REMEMBERED_MS ? entry.value : null;
    },
    keysSince(value: Value, at: number): string[] {
      return [...entries].flatMap(([key, entry]) => entry.value === value && entry.at >= at ? [key] : []);
    },
    forget(key: string): void { entries.delete(key); }
  };
}

export function createOwnStructureChanges(): OwnStructureChanges {
  const changes = recentMemory<true>();
  const restored = recentMemory<ProtectedResourceSnapshot>();
  const leftCategories = recentMemory<string>();
  const keyOf = (kind: StructureChangeKind, resourceId: string): string => `${kind}:${resourceId}`;

  return {
    remember(kind, resourceId, at = timeNow()) {
      changes.set(keyOf(kind, resourceId), true, at);
    },
    forget(kind, resourceId) {
      changes.forget(keyOf(kind, resourceId));
    },
    includes(kind, resourceId, at = timeNow()) {
      return changes.get(keyOf(kind, resourceId), at) === true;
    },
    rememberRestored(resourceId, state, at = timeNow()) {
      restored.set(resourceId, state, at);
    },
    restoredState: (resourceId, at = timeNow()) => restored.get(resourceId, at),
    rememberLeftCategory(channelId, categoryId, at = timeNow()) {
      leftCategories.set(channelId, categoryId, at);
    },
    leftWithCategory: (categoryId, at) => leftCategories.keysSince(categoryId, at - LEFT_WITH_CATEGORY_MS)
  };
}
