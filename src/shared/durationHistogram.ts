export const DURATION_BUCKETS_MS = [5, 25, 100, 250, 500, 1_000, 2_500, 5_000, 10_000, 30_000, 120_000] as const;

export interface DurationHistogram {
  count: number;
  sumMs: number;
  bucketCounts: number[];
}

export type DurationHistograms = Record<string, DurationHistogram>;

export function observeDuration(histograms: DurationHistograms, key: string, durationMs: number): void {
  const elapsed = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  const histogram = (Object.hasOwn(histograms, key) ? histograms[key] : undefined)
    ?? { count: 0, sumMs: 0, bucketCounts: DURATION_BUCKETS_MS.map(() => 0) };
  histogram.count += 1;
  histogram.sumMs += elapsed;
  const bucket = DURATION_BUCKETS_MS.findIndex(limit => elapsed <= limit);
  if (bucket >= 0) histogram.bucketCounts[bucket] = (histogram.bucketCounts[bucket] ?? 0) + 1;
  histograms[key] = histogram;
}
