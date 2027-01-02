import { createAlertingScheduledTask, type ScheduledTaskReporting } from "./alertingScheduledTask.js";
import type { ScheduledTaskRunner } from "./scheduledTaskRunner.js";

const DEPARTED_GUILDS_INTERVAL_MS = 60 * 60 * 1000;

export function createDepartedGuildsTask(deps: ScheduledTaskReporting & { reconcile: (signal: AbortSignal) => Promise<void> }): ScheduledTaskRunner {
  return createAlertingScheduledTask({
    ...deps,
    intervalMs: DEPARTED_GUILDS_INTERVAL_MS,
    task: signal => deps.reconcile(signal),
    logContext: "DEPARTED_GUILDS",
    failureMessage: "Verificarea serverelor parasite a esuat",
    alertKind: "guilds:departed-cleanup",
    alertTitle: "Curatarea datelor serverelor parasite esueaza repetat"
  });
}
