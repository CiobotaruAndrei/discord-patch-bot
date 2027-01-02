import { timeNow } from "../../shared/clock.js";
import { errorDetail } from "../../shared/errors.js";
import { createFailureLog } from "../../shared/failureLog.js";
import type { LoggerFunction } from "../../shared/logging.js";

export interface ScheduledTaskResult {
  status: "completed" | "failed" | "skipped";
  durationMs: number;
  error?: unknown;
}

export interface ScheduledTaskRunner {
  start: () => void;
  stop: () => Promise<void>;
  runNow: () => Promise<ScheduledTaskResult>;
  runInBackground: () => void;
}

interface CreateScheduledTaskRunnerDeps {
  intervalMs: number;
  task: (signal: AbortSignal) => void | Promise<void>;
  logger: LoggerFunction;
  onResult?: (result: ScheduledTaskResult) => void;
  setIntervalFn?: typeof setInterval;
  clearIntervalFn?: typeof clearInterval;
  shutdownTimeoutMs?: number | undefined;
}

export function createScheduledTaskRunner(deps: CreateScheduledTaskRunnerDeps): ScheduledTaskRunner {
  const setIntervalFn = deps.setIntervalFn ?? setInterval;
  const clearIntervalFn = deps.clearIntervalFn ?? clearInterval;
  const failures = createFailureLog(deps.logger, "SCHEDULED_TASK");
  let timer: ReturnType<typeof setInterval> | null = null;
  let active: Promise<ScheduledTaskResult> | null = null;
  let abortController: AbortController | null = null;

  async function runNow(): Promise<ScheduledTaskResult> {
    if (active) {
      const result = { status: "skipped", durationMs: 0 } satisfies ScheduledTaskResult;
      deps.onResult?.(result);
      return result;
    }
    const startedAt = timeNow();
    const controller = new AbortController();
    abortController = controller;
    active = (async () => {
      try {
        await deps.task(controller.signal);
        return { status: "completed", durationMs: Math.max(0, timeNow() - startedAt) } satisfies ScheduledTaskResult;
      } catch (error) {
        return { status: "failed", durationMs: Math.max(0, timeNow() - startedAt), error } satisfies ScheduledTaskResult;
      }
    })();
    try {
      const result = await active;
      if (deps.onResult) deps.onResult(result);
      else if (result.status === "failed") deps.logger("ERROR", "SCHEDULED_TASK", "O sarcina periodica a esuat", errorDetail(result.error));
      return result;
    } finally {
      active = null;
      abortController = null;
    }
  }

  function runInBackground(): void {
    runNow().catch(failures.instead("runNow", undefined));
  }

  function start(): void {
    if (timer) return;
    timer = setIntervalFn(runInBackground, deps.intervalMs);
    if (typeof timer.unref === "function") timer.unref();
  }

  async function stop(): Promise<void> {
    if (timer) clearIntervalFn(timer);
    timer = null;
    abortController?.abort();
    const running = active;
    if (!running) return;
    const shutdownTimeoutMs = deps.shutdownTimeoutMs ?? 5000;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        running.then(() => undefined),
        new Promise<void>(resolve => { timeout = setTimeout(resolve, shutdownTimeoutMs); })
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  return { start, stop, runNow, runInBackground };
}
