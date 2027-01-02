import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import { createFailureLog } from "../../shared/failureLog.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { CronMetricRecorder } from "../../shared/metricRecorderPorts.js";
import type { PeriodicCheck, PeriodicCheckClient } from "../../features/notification-delivery/periodicCheck.js";
import type { CronHealthSnapshot } from "./schedulerTypes.js";
import { limitCheckTime } from "./checkTimeLimit.js";
import { createCronHealthWindow } from "./cronHealthWindow.js";
import { runCronJobs, startCronJobs, type CheckSchedule } from "./cronJobRunner.js";
import { computeCronDelay, type CronScheduleConfig } from "./cronScheduleConfig.js";
import { createLockHeartbeat } from "./lockHeartbeat.js";
import { createRearmingTimer } from "./rearmingTimer.js";

type ErrorFormatter = (err: unknown) => string;
type AdminAlert = (kind: AdminAlertKind, title: string, body: string, guildId?: string, subject?: string) => Promise<unknown>;
type AcquireDbLock = (jobName: string, ttlMs: number) => Promise<string | null>;
type RenewDbLock = (jobName: string, token: string, ttlMs: number) => Promise<boolean>;
type ReleaseDbLock = (jobName: string, token: string) => Promise<unknown>;

interface MongooseLike {
  connection: {
    readyState: number;
  };
}

interface PerformanceLike {
  now: () => number;
}

interface CryptoLike {
  randomBytes: (size: number) => {
    toString: (encoding: BufferEncoding) => string;
  };
}

interface DiscordClientLike extends PeriodicCheckClient {
  isReady: () => boolean;
}

interface LifecycleState {
  isShuttingDown: boolean;
}

interface RequestContextStore {
  requestId: string;
  abortSignal?: AbortSignal;
}

interface RequestContext {
  run: <T>(store: RequestContextStore, callback: () => Promise<T>) => Promise<T>;
}

export interface ScheduleRunnerDeps {
  mongoose: MongooseLike;
  performance: PerformanceLike;
  crypto: CryptoLike;
  logger: LoggerFunction;
  env: Pick<RuntimeEnv, "GLOBAL_HEALTH_WINDOW" | "GLOBAL_HEALTH_MIN_RATIO">;
  acquireDbLock: AcquireDbLock;
  renewDbLock: RenewDbLock;
  releaseDbLock: ReleaseDbLock;
  adminAlert: AdminAlert;
  client: DiscordClientLike;
  games: readonly GameConfig[];
  metrics: CronMetricRecorder;
  lifecycle: LifecycleState;
  errorMessage: ErrorFormatter;
  errorDetail: ErrorFormatter;
  requestContext: RequestContext;
}

export interface ScheduleRunner {
  name: string;
  scheduleNext: () => void;
  runNow: () => Promise<void>;
  stop: () => Promise<void>;
  getHealthSnapshot: () => CronHealthSnapshot;
}

export function createScheduleRunner({ name, checks }: CheckSchedule, timing: CronScheduleConfig, deps: ScheduleRunnerDeps): ScheduleRunner {
  const {
    mongoose, performance, crypto, logger, env, acquireDbLock, renewDbLock, releaseDbLock, adminAlert,
    client, games, metrics, lifecycle, errorMessage, errorDetail, requestContext
  } = deps;
  const lockName = `cron_${name}`;
  const intervalMs = Math.max(timing.cronIntervalMs, ...checks.map(check => check.minIntervalMs ?? 0));
  const lockTtlMs = Math.max(timing.lockTtlMs, intervalMs + 60_000);
  const health = createCronHealthWindow(env, logger, name);
  let cycleAbort: AbortController | null = null;
  let inFlight: Promise<void> | null = null;

  const timer = createRearmingTimer({
    isShuttingDown: () => lifecycle.isShuttingDown,
    delayMs: () => computeCronDelay(intervalMs, timing.cronJitterMs),
    onTick: () => { runNow().catch(notes.instead("runNow", undefined)); }
  });
  const heartbeat = createLockHeartbeat({
    lockName, renewDbLock, lockTtlMs,
    heartbeatIntervalMs: timing.heartbeatIntervalMs,
    isShuttingDown: () => lifecycle.isShuttingDown,
    logger,
    logContext: "CRON_HEARTBEAT",
    errorMessage,
    onLost: () => cycleAbort?.abort()
  });

  const notes = createFailureLog(logger, "CRON");

  function runNow(): Promise<void> {
    inFlight ??= runOnce().finally(() => {
      inFlight = null;
      timer.schedule();
    });
    return inFlight;
  }

  async function runOnce(): Promise<void> {
    if (lifecycle.isShuttingDown) return;
    if (mongoose.connection.readyState !== 1) {
      logger("WARN", "CRON", `Mongo nu e conectat, sar peste verificarea ${name}`);
      return;
    }
    if (!client.isReady()) {
      logger("WARN", "CRON", `Discord client nu e ready, sar peste verificarea ${name}`);
      return;
    }
    if (health.shouldSkipForGlobalHealth()) {
      metrics.skippedByHealth();
      return;
    }

    const lockStartedAt = performance.now();
    let lockToken: string | null;
    try {
      lockToken = await acquireDbLock(lockName, lockTtlMs);
    } catch (err) {
      metrics.errored();
      health.recordHealth(false, Math.round(performance.now() - lockStartedAt));
      logger("ERROR", "CRON", `Nu am putut obtine lock-ul verificarii ${name}`, errorDetail(err));
      adminAlert("cron:lock", "Botul nu a putut obtine lock-ul cron", `${name}: ${errorMessage(err)}`).catch(notes.instead("adminAlert", null));
      return;
    }
    if (!lockToken) {
      metrics.skippedByLock();
      logger("INFO", "CRON", `Verificarea ${name} ruleaza in alta instanta, sar peste ea`);
      return;
    }
    const abort = new AbortController();
    cycleAbort = abort;
    if (lifecycle.isShuttingDown) abort.abort();
    heartbeat.start(lockToken);
    try {
      await runChecks(abort.signal);
    } finally {
      heartbeat.stop();
      await releaseDbLock(lockName, lockToken).catch(notes.instead("releaseDbLock", null));
      cycleAbort = null;
    }
  }

  async function runChecks(cycleSignal: AbortSignal): Promise<void> {
    metrics.ran();
    const run = metrics.currentCycle();
    const startedAt = performance.now();
    let timedOut = false;
    logger("INFO", "CRON", `Pornire verificare ${name} #${run}`);

    const runCheck = async (check: PeriodicCheck): Promise<void> => {
      const checkStartedAt = performance.now();
      const limit = limitCheckTime(cycleSignal, timing.checkTimeLimitMs, () => {
        logger("WARN", "CRON", `Verificarea ${check.label} a depasit limita de ${timing.checkTimeLimitMs}ms si este oprita`);
        adminAlert("cron:timeout", "O verificare periodica a depasit limita de timp", check.label, undefined, check.label).catch(notes.instead("adminAlert", null));
      });
      const requestId = `cron-${check.label}-${run}-${crypto.randomBytes(3).toString("hex")}`;
      try {
        await requestContext.run({ requestId, abortSignal: limit.signal }, async () => {
          await check.run({ client, games, shouldAbort: () => lifecycle.isShuttingDown || limit.signal.aborted });
        });
      } finally {
        limit.finish();
        if (limit.timedOut()) timedOut = true;
        metrics.jobFinished(check.label, performance.now() - checkStartedAt);
      }
    };

    const failures = await runCronJobs(startCronJobs(checks, runCheck));
    const durationMs = Math.round(performance.now() - startedAt);
    if (failures.length > 0) {
      metrics.errored();
      for (const failure of failures) logger("ERROR", "CRON", `Eroare in verificarea ${failure.label} #${run}`, errorDetail(failure.reason));
      const details = failures.map(failure => `${failure.label}: ${errorMessage(failure.reason)}`).join(" | ");
      adminAlert("cron:fatal", "Eroare in ciclul de verificare", `#${run}: ${details}`, undefined, name).catch(notes.instead("adminAlert", null));
    } else if (timedOut || cycleSignal.aborted) {
      metrics.aborted();
      logger("WARN", "CRON", `Verificare ${name} #${run} abandonata`);
    } else {
      logger("INFO", "CRON", `Verificare ${name} #${run} finalizata in ${durationMs}ms`);
    }
    health.recordHealth(failures.length === 0 && !timedOut && !cycleSignal.aborted, durationMs);
  }

  async function stop(): Promise<void> {
    cycleAbort?.abort();
    timer.stop();
    await inFlight?.catch(() => undefined);
    timer.stop();
    heartbeat.stop();
  }

  return { name, scheduleNext: timer.schedule, runNow, stop, getHealthSnapshot: health.getHealthSnapshot };
}
