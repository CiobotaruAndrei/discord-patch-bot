"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import { errorMessage } from "../../shared/errors.js";
import { createFailureLog } from "../../shared/failureLog.js";
const DEFAULT_SWEEP_INTERVAL_MS = 60_000;

interface SweepTimer {
  unref?: () => void;
}

interface SweepTaskDeps {
  sweep: () => Promise<string[]>;
  intervalMs?: number;
  logger: LoggerFunction;
  setTimer?: (handler: () => void, ms: number) => SweepTimer;
  clearTimer?: (handle: SweepTimer) => void;
}

export function createAntiRaidSweepTask(deps: SweepTaskDeps) {
  const intervalMs = deps.intervalMs ?? DEFAULT_SWEEP_INTERVAL_MS;
  const intervals = new Map<SweepTimer, NodeJS.Timeout>();
  const setTimer = deps.setTimer ?? ((handler: () => void, ms: number): SweepTimer => {
    const interval = setInterval(handler, ms);
    const timer: SweepTimer = { unref: () => { interval.unref(); } };
    intervals.set(timer, interval);
    return timer;
  });
  const clearTimer = deps.clearTimer ?? ((timer: SweepTimer) => {
    clearInterval(intervals.get(timer));
    intervals.delete(timer);
  });
  const failures = createFailureLog(deps.logger, "ANTI_RAID");
  let handle: SweepTimer | null = null;
  let running = false;

  async function runOnce(): Promise<string[]> {
    if (running) return [];
    running = true;
    try {
      return await deps.sweep();
    } catch (error: unknown) {
      deps.logger("ERROR", "ANTI_RAID", "Ciclul periodic anti-raid a esuat", {
        error: errorMessage(error)
      });
      return [];
    } finally {
      running = false;
    }
  }

  function start(): void {
    if (handle) return;
    handle = setTimer(() => { runOnce().catch(failures.instead("runOnce", undefined)); }, intervalMs);
    handle.unref?.();
  }

  function stop(): void {
    if (!handle) return;
    clearTimer(handle);
    handle = null;
  }

  return { start, stop };
}
