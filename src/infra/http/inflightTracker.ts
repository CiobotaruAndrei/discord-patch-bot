"use strict";

export interface InflightTracker {
  withInflightTimeout: <T>(promise: Promise<T>, label: string) => Promise<T>;
}

export function createInflightTracker(timeoutMs: number): InflightTracker {
  function withInflightTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error(`Inflight timeout (${label})`)),
        timeoutMs
      );
    });
    return Promise.race([promise, timeoutPromise]).finally(() => {
      if (timeoutId) clearTimeout(timeoutId);
    });
  }

  return { withInflightTimeout };
}
