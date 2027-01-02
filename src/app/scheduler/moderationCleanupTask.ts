import { createAlertingScheduledTask, type ScheduledTaskReporting } from "./alertingScheduledTask.js";
import type { ScheduledTaskRunner } from "./scheduledTaskRunner.js";

interface CreateModerationCleanupTaskDeps extends ScheduledTaskReporting {
  cleanupExpired: () => Promise<void>;
  intervalMs?: number;
  alertAfterConsecutiveFailures?: number;
}

export const MODERATION_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

export function createModerationCleanupTask(deps: CreateModerationCleanupTaskDeps): ScheduledTaskRunner {
  return createAlertingScheduledTask({
    ...deps,
    intervalMs: deps.intervalMs ?? MODERATION_CLEANUP_INTERVAL_MS,
    task: () => deps.cleanupExpired(),
    logContext: "MODERATION_LIFECYCLE",
    failureMessage: "Curatarea periodica a sanctiunilor expirate a esuat",
    alertKind: "moderation:cleanup-periodic",
    alertTitle: "Curatarea periodica a sanctiunilor esueaza repetat"
  });
}
