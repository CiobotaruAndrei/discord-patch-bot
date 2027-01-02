export type OperatorEventKind = "command" | "problem" | "source";

export interface OperatorEvent {
  kind: OperatorEventKind;
  name: string;
  title: string;
  counts?: "count" | "failures";
}

export interface OperatorActivityEntry {
  kind: OperatorEventKind;
  title: string;
  count: number;
  failures: number;
}

export interface OperatorActivityStore {
  record: (event: OperatorEvent) => Promise<void>;
  recordServers: (servers: number) => Promise<void>;
  serversIn: (week: string) => Promise<number | null>;
  entriesOf: (week: string) => Promise<OperatorActivityEntry[]>;
  claimReport: (week: string) => Promise<boolean>;
  releaseReport: (week: string) => Promise<void>;
}

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export function weekOf(date: Date, weeksAgo = 0): string {
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  const monday = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - daysSinceMonday - weeksAgo * 7);
  return new Date(monday).toISOString().slice(0, 10);
}

export function lastDayOf(week: string): string {
  return new Date(Date.parse(week) + 6 * ONE_DAY_MS).toISOString().slice(0, 10);
}
