import type { LoggerFunction } from "../../shared/logging.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { CronHealthReport, CronHealthSnapshot } from "./schedulerTypes.js";

interface HealthEntry {
  success: boolean;
  durationMs: number;
}

export function createCronHealthWindow(env: Pick<RuntimeEnv, "GLOBAL_HEALTH_WINDOW" | "GLOBAL_HEALTH_MIN_RATIO">, logger: LoggerFunction, checkName: string) {
  const healthWindow: HealthEntry[] = [];
  let healthSkipScheduled = false;

  function recordHealth(success: boolean, durationMs: number): void {
    healthWindow.push({ success, durationMs });
    if (healthWindow.length > env.GLOBAL_HEALTH_WINDOW) healthWindow.shift();
  }

  function shouldSkipForGlobalHealth(): boolean {
    if (healthSkipScheduled) {
      healthSkipScheduled = false;
      healthWindow.length = 0;
      return false;
    }
    if (healthWindow.length < env.GLOBAL_HEALTH_WINDOW) return false;
    const successCount = healthWindow.filter(entry => entry.success).length;
    const ratio = (successCount / healthWindow.length) * 100;
    if (ratio < env.GLOBAL_HEALTH_MIN_RATIO) {
      healthSkipScheduled = true;
      logger("WARN", "CRON_HEALTH",
        `${checkName}: rata de succes ${ratio.toFixed(0)}% < ${env.GLOBAL_HEALTH_MIN_RATIO}% in ultimele ${healthWindow.length} rulari. ` +
        "Sar peste rularea curenta pentru backoff.");
      return true;
    }
    return false;
  }

  function getHealthSnapshot(): CronHealthSnapshot {
    if (!healthWindow.length) {
      return { successRatio: null, windowSize: 0, healthSkipScheduled };
    }
    const successCount = healthWindow.filter(entry => entry.success).length;
    const totalDurationMs = healthWindow.reduce((sum, entry) => sum + entry.durationMs, 0);
    return {
      successRatio: Math.round((successCount / healthWindow.length) * 100),
      windowSize: healthWindow.length,
      healthSkipScheduled,
      avgDurationMs: Math.round(totalDurationMs / healthWindow.length)
    };
  }

  return { recordHealth, shouldSkipForGlobalHealth, getHealthSnapshot };
}

export function combineHealthSnapshots(entries: ReadonlyArray<readonly [string, CronHealthSnapshot]>): CronHealthReport {
  const measured = entries.map(([, snapshot]) => snapshot).filter(snapshot => snapshot.successRatio !== null);
  const windowSize = measured.reduce((sum, snapshot) => sum + snapshot.windowSize, 0);
  const average = (value: (snapshot: CronHealthSnapshot) => number): number =>
    Math.round(measured.reduce((sum, snapshot) => sum + value(snapshot) * snapshot.windowSize, 0) / windowSize);
  return {
    successRatio: windowSize > 0 ? average(snapshot => snapshot.successRatio ?? 0) : null,
    windowSize,
    healthSkipScheduled: entries.some(([, snapshot]) => snapshot.healthSkipScheduled),
    ...(windowSize > 0 ? { avgDurationMs: average(snapshot => snapshot.avgDurationMs ?? 0) } : {}),
    checks: Object.fromEntries(entries)
  };
}
