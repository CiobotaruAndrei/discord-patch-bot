import { timeNow } from "./clock.js";

export interface ExpiringMemory<T> {
  get: (key: string) => T | undefined;
  set: (key: string, value: T) => void;
  delete: (key: string) => void;
  clear: () => void;
  sweep: () => void;
  size: () => number;
}

interface ExpiringMemoryOptions {
  ttlMs?: number | (() => number);
  maxEntries: number;
  now?: (() => number) | undefined;
}

export function createExpiringMemory<T>({ ttlMs = Number.POSITIVE_INFINITY, maxEntries, now = timeNow }: ExpiringMemoryOptions): ExpiringMemory<T> {
  const entries = new Map<string, { value: T; expiresAt: number }>();
  const lifetime = typeof ttlMs === "function" ? ttlMs : () => ttlMs;

  function get(key: string): T | undefined {
    const entry = entries.get(key);
    if (!entry) return undefined;
    entries.delete(key);
    if (entry.expiresAt <= now()) return undefined;
    entries.set(key, entry);
    return entry.value;
  }

  function set(key: string, value: T): void {
    entries.delete(key);
    if (maxEntries <= 0 || lifetime() <= 0) return;
    entries.set(key, { value, expiresAt: now() + lifetime() });
    for (const oldest of entries.keys()) {
      if (entries.size <= maxEntries) break;
      entries.delete(oldest);
    }
  }

  function sweep(): void {
    const at = now();
    for (const [key, entry] of entries) if (entry.expiresAt <= at) entries.delete(key);
  }

  return { get, set, delete: key => { entries.delete(key); }, clear: () => entries.clear(), sweep, size: () => entries.size };
}
