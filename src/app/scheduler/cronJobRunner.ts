import type { PeriodicCheck, PeriodicCheckCycle } from "../../features/notification-delivery/periodicCheck.js";

export interface CronJob {
  label: string;
  run: Promise<unknown>;
}

export interface CronJobFailure {
  label: string;
  reason: unknown;
}

export function assertUniqueCheckLabels(checks: readonly PeriodicCheck[]): void {
  const repeated = checks.map(check => check.label).filter((label, index, labels) => labels.indexOf(label) !== index);
  if (repeated.length > 0) throw new Error(`Verificari periodice cu acelasi nume: ${repeated.join(", ")}`);
}

export function buildCronCycleJobs(checks: readonly PeriodicCheck[], cycle: PeriodicCheckCycle, behindSchedule: boolean): CronJob[] {
  const due = checks.filter(check => !behindSchedule || !check.skippedWhenBehind);
  const start = async (check: PeriodicCheck): Promise<unknown> => check.run(cycle);
  const started = new Map(due.filter(check => check.queues !== "reads").map(check => [check.label, start(check)] as const));
  const queuesSettled = Promise.allSettled(due.flatMap(check => check.queues === "fills" ? [started.get(check.label)] : []));
  return due.map(check => ({
    label: check.label,
    run: started.get(check.label) ?? queuesSettled.then(() => start(check))
  }));
}

export async function runCronJobs(jobs: CronJob[], onFinished: (label: string) => void): Promise<CronJobFailure[]> {
  const settled = await Promise.allSettled(jobs.map(job => job.run.finally(() => onFinished(job.label))));
  const failures: CronJobFailure[] = [];
  settled.forEach((result, index) => {
    if (result.status === "rejected") failures.push({ label: jobs[index].label, reason: result.reason });
  });
  return failures;
}
