import type { PeriodicCheck } from "../../features/notification-delivery/periodicCheck.js";

interface CronJob {
  label: string;
  run: Promise<unknown>;
}

export interface CronJobFailure {
  label: string;
  reason: unknown;
}

export interface CheckSchedule {
  name: string;
  checks: readonly PeriodicCheck[];
}

const SHARED_QUEUES_SCHEDULE = "notificationQueues";

export function assertUniqueCheckLabels(checks: readonly PeriodicCheck[]): void {
  const repeated = checks.map(check => check.label).filter((label, index, labels) => labels.indexOf(label) !== index);
  if (repeated.length > 0) throw new Error(`Verificari periodice cu acelasi nume: ${repeated.join(", ")}`);
}

export function checkSchedules(checks: readonly PeriodicCheck[]): CheckSchedule[] {
  const sharing = checks.filter(check => check.queues);
  const separate = checks.filter(check => !check.queues).map(check => ({ name: check.label, checks: [check] }));
  return sharing.length > 0 ? [{ name: SHARED_QUEUES_SCHEDULE, checks: sharing }, ...separate] : separate;
}

export function startCronJobs(checks: readonly PeriodicCheck[], run: (check: PeriodicCheck) => Promise<unknown>): CronJob[] {
  const start = async (check: PeriodicCheck): Promise<unknown> => run(check);
  const started = new Map(checks.filter(check => check.queues !== "reads").map(check => [check.label, start(check)] as const));
  const queuesSettled = Promise.allSettled(checks.flatMap(check => check.queues === "fills" ? [started.get(check.label)] : []));
  return checks.map(check => ({
    label: check.label,
    run: started.get(check.label) ?? queuesSettled.then(() => start(check))
  }));
}

export async function runCronJobs(jobs: CronJob[]): Promise<CronJobFailure[]> {
  const settled = await Promise.allSettled(jobs.map(job => job.run));
  const failures: CronJobFailure[] = [];
  settled.forEach((result, index) => {
    if (result.status === "rejected") failures.push({ label: jobs[index].label, reason: result.reason });
  });
  return failures;
}
