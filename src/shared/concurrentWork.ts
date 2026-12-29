import type { ConcurrentRunOptions, ConcurrentRunResult } from "./concurrencyPort.js";

export type MaybePromise<T> = T | Promise<T>;

export async function runConcurrent<T>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => MaybePromise<unknown>,
  { shouldAbort = null, errorLogger = null }: ConcurrentRunOptions<T> = {}
): Promise<ConcurrentRunResult<T>> {
  if (!Array.isArray(items) || items.length === 0) return { processed: 0, errors: [] };
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  let nextIndex = 0;
  let processed = 0;
  const errors: ConcurrentRunResult<T>["errors"] = [];

  async function worker(): Promise<void> {
    while (true) {
      if (shouldAbort && shouldAbort()) return;
      const myIndex = nextIndex++;
      if (myIndex >= items.length) return;
      try {
        await fn(items[myIndex], myIndex);
        processed++;
      } catch (err) {
        errors.push({ index: myIndex, item: items[myIndex], error: err });
        if (errorLogger) {
          try { errorLogger(items[myIndex], err); } catch {}
        }
      }
    }
  }

  const workers = Array.from({ length: workerCount }, () => worker());
  await Promise.all(workers);
  return { processed, errors };
}

export async function mapWithConcurrency<T, R>(items: readonly T[], concurrency: number, mapper: (item: T, index: number) => MaybePromise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  if (items.length === 0) return results;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  let nextIndex = 0;
  async function worker(): Promise<void> {
    while (true) {
      const myIndex = nextIndex++;
      if (myIndex >= items.length) return;
      results[myIndex] = await mapper(items[myIndex], myIndex);
    }
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
