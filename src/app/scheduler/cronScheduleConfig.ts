import type { LoggerFunction } from "../../shared/logging.js";
import type { BotConfig } from "../../config/configTypes.js";

import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";

export type CronScheduleEnv = Pick<RuntimeEnv, "CRON_INTERVAL_MS" | "CRON_JITTER_MS" | "CRON_CYCLE_BUDGET_MS">;

export interface CronScheduleConfig {
  cronIntervalMs: number;
  lockTtlMs: number;
  heartbeatIntervalMs: number;
  cronJitterMs: number;
  cronCycleBudgetMs: number;
}

export function computeCronDelay(intervalMs: number, jitterMs: number, random: () => number = Math.random): number {
  if (jitterMs <= 0) return intervalMs;
  const offset = Math.round((random() * 2 - 1) * jitterMs);
  return Math.max(1000, intervalMs + offset);
}

export function resolveCronScheduleConfig(config: BotConfig, env: CronScheduleEnv, logger: LoggerFunction): CronScheduleConfig {
  const allowedIntervals = new Set([
    10 * 60 * 1000,
    15 * 60 * 1000,
    30 * 60 * 1000,
    60 * 60 * 1000
  ]);
  const configuredIntervalMinutes = config.checkIntervalMinutes;
  const configIntervalMs = typeof configuredIntervalMinutes === "number"
    && Number.isFinite(configuredIntervalMinutes)
    && configuredIntervalMinutes > 0
    ? Math.round(configuredIntervalMinutes * 60 * 1000)
    : 30 * 60 * 1000;
  const requestedIntervalMs = env.CRON_INTERVAL_MS ?? configIntervalMs;
  const cronIntervalMs = allowedIntervals.has(requestedIntervalMs) ? requestedIntervalMs : configIntervalMs;
  if (requestedIntervalMs !== cronIntervalMs) {
    logger("WARN", "CONFIG",
      `CRON_INTERVAL_MS=${requestedIntervalMs} nu este intr-o valoare suportata ` +
      `(10/15/30/60 min). Folosesc default ${configIntervalMs}.`);
  }

  const lockTtlMs = Math.max(cronIntervalMs + 60_000, 5 * 60 * 1000);
  const heartbeatIntervalMs = Math.max(15_000, Math.floor(lockTtlMs / 3));
  const requestedBudgetMs = env.CRON_CYCLE_BUDGET_MS ?? cronIntervalMs;
  const cronCycleBudgetMs = Math.min(requestedBudgetMs, lockTtlMs);
  if (cronCycleBudgetMs !== requestedBudgetMs) {
    logger("WARN", "CONFIG", `CRON_CYCLE_BUDGET_MS=${requestedBudgetMs} depaseste durata blocarii ciclului. Folosesc ${cronCycleBudgetMs}.`);
  }

  return { cronIntervalMs, lockTtlMs, heartbeatIntervalMs, cronJitterMs: env.CRON_JITTER_MS, cronCycleBudgetMs };
}
