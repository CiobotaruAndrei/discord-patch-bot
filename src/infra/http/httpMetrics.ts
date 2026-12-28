import type { DurationHistograms } from "../../shared/durationHistogram.js";

type HttpMetricsRef = { fetchSuccess: number; fetchFail: number; httpRetries: number; rateLimitHits: number; sourceRequestDurations: DurationHistograms };

function createInitialHttpMetrics(): HttpMetricsRef {
  return { fetchSuccess: 0, fetchFail: 0, httpRetries: 0, rateLimitHits: 0, sourceRequestDurations: {} };
}

export { createInitialHttpMetrics };
export type { HttpMetricsRef };
