export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function recordOf(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

export function listOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function recordsIn(value: unknown): Record<string, unknown>[] {
  return listOf(value).filter(isRecord);
}

export function textOf(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function textOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function dateOrNull(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== "string" && typeof value !== "number") return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function isOneOf<const T>(allowed: readonly T[], value: unknown): value is T {
  return allowed.some(candidate => candidate === value);
}

export function memberOf<const T extends string>(allowed: readonly T[], value: unknown): T | null {
  return allowed.find(candidate => candidate === value) ?? null;
}

export function jsonRecord(text: string): Record<string, unknown> {
  const parsed = JSON.parse(text);
  if (!isRecord(parsed)) throw new TypeError("Textul JSON nu contine un obiect");
  return parsed;
}

export function booleanOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export function textsIn(value: unknown): string[] {
  return listOf(value).filter(item => typeof item === "string");
}

export function optionalFieldsMatch(
  source: Record<string, unknown>,
  names: readonly string[],
  read: (value: unknown) => unknown
): boolean {
  return names.every(name => source[name] === undefined || source[name] === null || read(source[name]) !== null);
}

export function fieldOf(value: unknown, key: string): unknown {
  const found: unknown = value !== null && (typeof value === "object" || typeof value === "function") ? Reflect.get(value, key) : undefined;
  return found;
}

export function entriesOf(value: unknown): Array<[string, unknown]> {
  if (!(value instanceof Map)) return Object.entries(recordOf(value));
  const stored: ReadonlyMap<unknown, unknown> = value;
  return [...stored].flatMap(([key, entry]): Array<[string, unknown]> => typeof key === "string" ? [[key, entry]] : []);
}
