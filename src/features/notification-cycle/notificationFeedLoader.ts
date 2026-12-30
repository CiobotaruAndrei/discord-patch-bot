import { timeNow } from "../../shared/clock.js";

interface NotificationFeedSnapshot {
  payload: unknown;
  fetchedAt: Date;
}

interface NotificationFeedLoaderOptions<T> {
  snapshotId: string;
  fetchFresh: () => Promise<T[]>;
  decodeItem: (item: unknown) => T | null;
  persistFresh?: (items: T[]) => Promise<void>;
  loadSnapshot?: (id: string) => Promise<NotificationFeedSnapshot | null>;
  maxSnapshotAgeMs: number;
  onFallback: (error: unknown) => void;
  onSnapshotUnreadable: (error: unknown) => void;
  createUnavailableError?: (error: unknown) => Error;
  invalidSnapshotItemPolicy?: "reject-snapshot" | "drop-invalid";
  now?: () => number;
}

export async function loadNotificationFeed<T>(options: NotificationFeedLoaderOptions<T>): Promise<T[]> {
  try {
    const items = await options.fetchFresh();
    if (options.persistFresh) await options.persistFresh(items);
    return items;
  } catch (error: unknown) {
    const snapshot = options.loadSnapshot
      ? await options.loadSnapshot(options.snapshotId).catch((unreadable: unknown) => {
        options.onSnapshotUnreadable(unreadable);
        return null;
      })
      : null;
    const fetchedAt = snapshot?.fetchedAt instanceof Date ? snapshot.fetchedAt.getTime() : Number.NaN;
    const ageMs = (options.now ?? timeNow)() - fetchedAt;
    const fresh = Number.isFinite(fetchedAt) && ageMs >= 0 && ageMs < options.maxSnapshotAgeMs;
    if (!fresh || !Array.isArray(snapshot?.payload)) throw options.createUnavailableError?.(error) ?? error;
    const invalidSnapshotItemPolicy = options.invalidSnapshotItemPolicy ?? "reject-snapshot";
    const decodeSnapshotItem = (item: unknown): T | null => {
      try {
        return options.decodeItem(item);
      } catch {
        return null;
      }
    };
    const items = snapshot.payload.flatMap(item => {
      const decoded = decodeSnapshotItem(item);
      return decoded === null ? [] : [decoded];
    });
    if (invalidSnapshotItemPolicy === "reject-snapshot" && items.length < snapshot.payload.length) {
      throw options.createUnavailableError?.(error) ?? error;
    }
    if (snapshot.payload.length > 0 && items.length === 0) {
      throw options.createUnavailableError?.(error) ?? error;
    }
    options.onFallback(error);
    return items;
  }
}
