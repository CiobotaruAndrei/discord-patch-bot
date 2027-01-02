import { createAlertingScheduledTask, type ScheduledTaskReporting } from "./alertingScheduledTask.js";
import type { ScheduledTaskRunner } from "./scheduledTaskRunner.js";

const BACKUP_CHECK_INTERVAL_MS = 10 * 60 * 1000;

export function createDatabaseBackupTask(deps: ScheduledTaskReporting & { backUpIfDue: (signal: AbortSignal) => Promise<void> }): ScheduledTaskRunner {
  return createAlertingScheduledTask({
    ...deps,
    intervalMs: BACKUP_CHECK_INTERVAL_MS,
    task: signal => deps.backUpIfDue(signal),
    logContext: "DATABASE_BACKUP",
    failureMessage: "Copia zilnica a bazei de date a esuat",
    alertKind: "database:backup-failed",
    alertTitle: "Copia zilnica a bazei de date esueaza repetat"
  });
}
