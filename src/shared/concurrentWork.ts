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
  const queue = items.entries();
  let processed = 0;
  const errors: ConcurrentRunResult<T>["errors"] = [];

  async function worker(): Promise<void> {
    while (!shouldAbort?.()) {
      const next = queue.next();
      if (next.done) return;
      const [index, item] = next.value;
      try {
        await fn(item, index);
        processed++;
      } catch (err) {
        errors.push({ index, item, error: err });
        if (errorLogger) {
          try { errorLogger(item, err); } catch {}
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
  const queue = items.entries();
  async function worker(): Promise<void> {
    for (const [index, item] of queue) results[index] = await mapper(item, index);
  }
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}
