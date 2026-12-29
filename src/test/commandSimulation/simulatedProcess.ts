import { AsyncLocalStorage } from "node:async_hooks";

interface SimulatedProcess {
  stopped: boolean;
}

const running = new AsyncLocalStorage<SimulatedProcess>();

export function startSimulatedProcess<Result>(work: () => Result): { result: Result; stop: () => void } {
  const process: SimulatedProcess = { stopped: false };
  return { result: running.run(process, work), stop: () => { process.stopped = true; } };
}

export function processStopped(): boolean {
  return running.getStore()?.stopped === true;
}

export function afterProcessStops(work: () => void): void {
  if (processStopped()) running.exit(work); else work();
}

export function neverAnswered(): Promise<never> {
  return new Promise<never>(() => undefined);
}
