import { timeNow } from "./clock.js";
import type { LoggerFunction } from "./logging.js";
type TimedOperationKind = "command" | "job" | "mongo" | "source";

const SLOW_AFTER_MS: Readonly<Record<TimedOperationKind, number>> = { command: 5_000, job: 120_000, mongo: 250, source: 10_000 };
const REPEAT_AFTER_MS = 10 * 60_000;

const LOG_SUBJECT: Readonly<Record<TimedOperationKind, string>> = {
  command: "Comanda lenta",
  job: "Verificare periodica lenta",
  mongo: "Interogare MongoDB lenta",
  source: "Sursa externa lenta"
};

interface SlowOperationLogDeps {
  logger: LoggerFunction;
  now?: () => number;
}

export type ReportSlowOperation = (kind: TimedOperationKind, name: string, durationMs: number, meta?: Record<string, unknown>) => void;

export function createSlowOperationLog({ logger, now = timeNow }: SlowOperationLogDeps): ReportSlowOperation {
  const lastLoggedAt = new Map<string, number>();
  return (kind, name, durationMs, meta) => {
    if (durationMs < SLOW_AFTER_MS[kind]) return;
    const key = `${kind}:${name}`;
    const at = now();
    if (at - (lastLoggedAt.get(key) ?? Number.NEGATIVE_INFINITY) < REPEAT_AFTER_MS) return;
    lastLoggedAt.set(key, at);
    logger("WARN", "PERFORMANCE", `${LOG_SUBJECT[kind]}: ${name} a durat ${Math.round(durationMs)}ms`, meta);
  };
}
