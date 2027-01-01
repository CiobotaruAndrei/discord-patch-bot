import { numberFrom } from "./plainValues.js";

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

const UNITS: ReadonlyMap<string, number> = new Map([
  ...["s", "sec", "second", "seconds", "secunda", "secunde"].map(unit => [unit, SECOND_MS] as const),
  ...["m", "min", "minute", "minutes", "minut"].map(unit => [unit, MINUTE_MS] as const),
  ...["h", "hour", "hours", "ora", "ore"].map(unit => [unit, HOUR_MS] as const),
  ...["d", "day", "days", "zi", "zile"].map(unit => [unit, DAY_MS] as const),
  ...["w", "week", "weeks", "saptamana", "saptamani"].map(unit => [unit, 7 * DAY_MS] as const)
]);

const DURATION = /^(\d+)\s*(?:de\s+)?([a-z]+)$/;

export function parseDuration(text: string): number | null {
  const plain = text.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  const [, amount, name = ""] = DURATION.exec(plain) ?? [];
  const unit = UNITS.get(name);
  if (!unit) return null;
  const total = numberFrom(amount) * unit;
  return total > 0 && Number.isSafeInteger(total) ? total : null;
}

export function parseDurationWithin(text: string, limits: { min?: number; max: number }): number | null {
  const duration = parseDuration(text);
  return duration !== null && duration >= (limits.min ?? 0) && duration <= limits.max ? duration : null;
}

export function formatDuration(ms: number): string {
  if (ms >= 2 * DAY_MS && ms % DAY_MS === 0) return `${ms / DAY_MS}d`;
  if (ms % HOUR_MS === 0) return `${ms / HOUR_MS}h`;
  if (ms % MINUTE_MS === 0) return `${ms / MINUTE_MS}m`;
  return `${Math.round(ms / SECOND_MS)}s`;
}
