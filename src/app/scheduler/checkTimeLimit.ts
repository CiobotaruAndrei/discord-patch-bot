export interface LimitedCheck {
  signal: AbortSignal;
  timedOut: () => boolean;
  finish: () => void;
}

export function limitCheckTime(cycle: AbortSignal, limitMs: number, onTimeout: () => void): LimitedCheck {
  const controller = new AbortController();
  let expired = false;
  const abort = (): void => controller.abort();
  if (cycle.aborted) abort();
  else cycle.addEventListener("abort", abort, { once: true });
  const timer = limitMs > 0 ? setTimeout(() => {
    expired = true;
    abort();
    onTimeout();
  }, limitMs) : null;
  timer?.unref();
  return {
    signal: controller.signal,
    timedOut: () => expired,
    finish() {
      if (timer) clearTimeout(timer);
      cycle.removeEventListener("abort", abort);
    }
  };
}
