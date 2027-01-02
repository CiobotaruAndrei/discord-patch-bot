import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import { createFailureLog } from "../../shared/failureLog.js";
import type { LoggerFunction } from "../../shared/logging.js";
import { createScheduledTaskRunner, type ScheduledTaskRunner } from "./scheduledTaskRunner.js";
import type { ScheduledTaskMetricRecorder } from "../../shared/metricRecorderPorts.js";

const ALERT_AFTER_CONSECUTIVE_FAILURES = 3;

export interface ScheduledTaskReporting {
  metrics: ScheduledTaskMetricRecorder;
  logger: LoggerFunction;
  adminAlert: (kind: AdminAlertKind, title: string, body: string) => Promise<unknown>;
  errorMessage: (err: unknown) => string;
  errorDetail: (err: unknown) => string;
}

interface AlertingScheduledTaskDeps extends ScheduledTaskReporting {
  intervalMs: number;
  task: (signal: AbortSignal) => Promise<void>;
  logContext: string;
  failureMessage: string;
  alertKind: AdminAlertKind;
  alertTitle: string;
  alertAfterConsecutiveFailures?: number;
  shutdownTimeoutMs?: number;
}

export function createAlertingScheduledTask(deps: AlertingScheduledTaskDeps): ScheduledTaskRunner {
  const failures = createFailureLog(deps.logger, deps.logContext);
  const alertThreshold = deps.alertAfterConsecutiveFailures ?? ALERT_AFTER_CONSECUTIVE_FAILURES;
  let consecutiveFailures = 0;
  return createScheduledTaskRunner({
    logger: deps.logger,
    intervalMs: deps.intervalMs,
    task: signal => deps.task(signal),
    shutdownTimeoutMs: deps.shutdownTimeoutMs,
    onResult: result => {
      if (result.status === "completed") {
        consecutiveFailures = 0;
        deps.metrics.ran();
        return;
      }
      if (result.status !== "failed") return;
      consecutiveFailures++;
      deps.metrics.failed();
      deps.logger("ERROR", deps.logContext, deps.failureMessage, deps.errorDetail(result.error));
      if (consecutiveFailures < alertThreshold) return;
      deps.adminAlert(deps.alertKind, deps.alertTitle, deps.errorMessage(result.error)).catch(failures.instead("adminAlert", null));
      consecutiveFailures = 0;
    }
  });
}
