import type { LoggerFunction } from "../../shared/logging.js";
import { createScheduledTaskRunner, type ScheduledTaskRunner } from "./scheduledTaskRunner.js";

const CHECK_INTERVAL_MS = 30 * 60 * 1000;

interface WeeklyOperatorReportTaskDeps {
  sendIfDue: () => Promise<void>;
  logger: LoggerFunction;
  errorDetail: (err: unknown) => string;
}

export function createWeeklyOperatorReportTask({ sendIfDue, logger, errorDetail }: WeeklyOperatorReportTaskDeps): ScheduledTaskRunner {
  return createScheduledTaskRunner({
    logger,
    intervalMs: CHECK_INTERVAL_MS,
    task: () => sendIfDue(),
    onResult: result => {
      if (result.status === "failed") logger("ERROR", "OPERATOR_REPORT", "Verificarea raportului saptamanal a esuat", errorDetail(result.error));
    }
  });
}
