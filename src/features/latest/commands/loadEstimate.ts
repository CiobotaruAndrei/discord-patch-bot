import type { LoggerFunction } from "../../../shared/logging.js";
import { errorMessage } from "../../../shared/errors.js";

interface LoadEstimateDeps {
  getSystemTimes: () => Promise<Partial<Record<LoadEstimateKey, number>>>;
  saveSystemTime: (key: LoadEstimateKey, value: number) => Promise<unknown>;
  smoothTime: (estimate: number, actual: number) => number;
  logger: LoggerFunction;
}

export type LoadEstimateKey = "all" | "single" | "reduceri";

const DEFAULT_ESTIMATES_MS: Record<LoadEstimateKey, number> = { all: 35_000, single: 2_000, reduceri: 10_000 };

export function createLoadEstimate(deps: LoadEstimateDeps, key: LoadEstimateKey) {
  const { getSystemTimes, saveSystemTime, smoothTime, logger } = deps;

  async function read(): Promise<number> {
    try {
      return (await getSystemTimes())[key] || DEFAULT_ESTIMATES_MS[key];
    } catch (error: unknown) {
      logger("WARN", "LOAD_ESTIMATE", `Durata estimata ${key} nu a putut fi citita; folosesc valoarea implicita`, errorMessage(error));
      return DEFAULT_ESTIMATES_MS[key];
    }
  }

  async function record(estimateMs: number, actualMs: number): Promise<void> {
    try {
      await saveSystemTime(key, smoothTime(estimateMs, actualMs));
    } catch (error: unknown) {
      logger("WARN", "LOAD_ESTIMATE", `Durata ${key} nu a putut fi salvata; raspunsul nu este afectat`, errorMessage(error));
    }
  }

  return { read, record };
}
