import { AsyncLocalStorage } from "node:async_hooks";

interface SimulatedProcess {
  stopped: boolean;
  changesLeft: number | null;
  onStop: () => void;
}

const running = new AsyncLocalStorage<SimulatedProcess>();

export function startSimulatedProcess<Result>(work: () => Result): { result: Result; stop: () => void } {
  const process: SimulatedProcess = { stopped: false, changesLeft: null, onStop: () => undefined };
  return { result: running.run(process, work), stop: () => { process.stopped = true; } };
}

export async function runUntilStopped(changes: number, work: () => Promise<unknown>): Promise<boolean> {
  let onStop = (): void => undefined;
  const lost = new Promise<true>(resolve => { onStop = () => resolve(true); });
  const process: SimulatedProcess = { stopped: false, changesLeft: changes, onStop: () => onStop() };
  const stopped = await Promise.race([lost, running.run(process, work).then(() => false)]);
  process.stopped = true;
  return stopped;
}

export function stopsAfterThisChange(): boolean {
  const process = running.getStore();
  if (!process || process.changesLeft === null || process.stopped) return false;
  process.changesLeft -= 1;
  if (process.changesLeft > 0) return false;
  process.stopped = true;
  process.onStop();
  return true;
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
