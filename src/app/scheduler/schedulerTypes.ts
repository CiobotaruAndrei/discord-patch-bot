export interface CronHealthSnapshot {
  successRatio: number | null;
  windowSize: number;
  healthSkipScheduled: boolean;
  avgDurationMs?: number;
}

export interface CronHealthReport extends CronHealthSnapshot {
  checks: Record<string, CronHealthSnapshot>;
}

export interface CronController {
  scheduleNextCron: () => void;
  runCronCycle: () => Promise<void>;
  stop: () => void | Promise<void>;
  getHealthSnapshot: () => CronHealthReport;
}
