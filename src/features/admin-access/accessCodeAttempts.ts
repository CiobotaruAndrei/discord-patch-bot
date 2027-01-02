import { timeNow } from "../../shared/clock.js";

const LOCK_MS = 15 * 60_000;
const FAILURE_WINDOW_MS = 10 * 60_000;
const MAX_FAILURES = 5;
const MAX_ENTRIES = 1000;

interface FailedAttempts {
  count: number;
  firstFailedAt: number;
  lockedUntil: number;
}

export interface AccessCodeAttempts {
  recordFailure: (userId: string) => { count: number; justLocked: boolean };
  isLocked: (userId: string) => boolean;
  clear: (userId: string) => void;
}

export function createAccessCodeAttempts(now: () => number = timeNow): AccessCodeAttempts {
  const failures = new Map<string, FailedAttempts>();

  function expired(attempts: FailedAttempts, at: number): boolean {
    return attempts.lockedUntil <= at && attempts.firstFailedAt + FAILURE_WINDOW_MS < at;
  }

  function activeAttempts(userId: string, at: number): FailedAttempts | null {
    const attempts = failures.get(userId);
    if (!attempts) return null;
    if (!expired(attempts, at)) return attempts;
    failures.delete(userId);
    return null;
  }

  function makeRoom(at: number): void {
    for (const [userId, attempts] of failures) {
      if (expired(attempts, at)) failures.delete(userId);
    }
    for (const userId of failures.keys()) {
      if (failures.size < MAX_ENTRIES) return;
      failures.delete(userId);
    }
  }

  return {
    recordFailure(userId) {
      const at = now();
      const current = activeAttempts(userId, at);
      if (!current) makeRoom(at);
      const next = current ?? { count: 0, firstFailedAt: at, lockedUntil: 0 };
      const wasLocked = next.lockedUntil > at;
      next.count += 1;
      if (next.count >= MAX_FAILURES) next.lockedUntil = at + LOCK_MS;
      failures.set(userId, next);
      return { count: next.count, justLocked: !wasLocked && next.lockedUntil > at };
    },
    isLocked(userId) {
      const at = now();
      return (activeAttempts(userId, at)?.lockedUntil ?? 0) > at;
    },
    clear(userId) {
      failures.delete(userId);
    }
  };
}
