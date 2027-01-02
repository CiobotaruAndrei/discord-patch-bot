import { createAlertingScheduledTask, type ScheduledTaskReporting } from "./alertingScheduledTask.js";
import type { ScheduledTaskRunner } from "./scheduledTaskRunner.js";
import type { ChannelLockRecoveryMetricRecorder } from "../../shared/metricRecorderPorts.js";

interface CreateChannelLockRecoveryTaskDeps extends ScheduledTaskReporting {
  runRecoveryCycle: () => Promise<{ converged: number }>;
  metrics: ChannelLockRecoveryMetricRecorder;
  intervalMs?: number;
  alertAfterConsecutiveFailures?: number;
}

const CHANNEL_LOCK_RECOVERY_INTERVAL_MS = 2 * 60 * 1000;

export function createChannelLockRecoveryTask(deps: CreateChannelLockRecoveryTaskDeps): ScheduledTaskRunner {
  return createAlertingScheduledTask({
    ...deps,
    intervalMs: deps.intervalMs ?? CHANNEL_LOCK_RECOVERY_INTERVAL_MS,
    task: async () => {
      const totals = await deps.runRecoveryCycle();
      deps.metrics.converged(totals.converged);
    },
    logContext: "LOCK_CHANNEL_RECOVERY",
    failureMessage: "Ciclul de recovery pentru divergentele lock/unlock a esuat",
    alertKind: "security:lock-recovery",
    alertTitle: "Recovery-ul divergentelor lock/unlock esueaza repetat"
  });
}
