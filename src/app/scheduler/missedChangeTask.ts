import { createScheduledTaskRunner } from "./scheduledTaskRunner.js";
import type { LoggerFunction } from "../../shared/logging.js";

const REVIEW_INTERVAL_MS = 5 * 60_000;
const FIRST_REVIEW_DELAY_MS = 20_000;

export function createMissedChangeTask(review: () => Promise<void>, logger: LoggerFunction): { start: () => void; stop: () => Promise<void> } {
  const runner = createScheduledTaskRunner({ intervalMs: REVIEW_INTERVAL_MS, task: review, logger });
  let first: NodeJS.Timeout | undefined;
  return {
    start() {
      runner.start();
      first ??= setTimeout(runner.runInBackground, FIRST_REVIEW_DELAY_MS).unref();
    },
    async stop() {
      clearTimeout(first);
      await runner.stop();
    }
  };
}
