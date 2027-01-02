import { textFrom } from "./plainValues.js";

export function idIfKnown(value: unknown): string | undefined {
  const id = textFrom(value).trim();
  return id === "" ? undefined : id;
}

export function requiredId(value: unknown, field: string): string {
  const id = idIfKnown(value);
  if (id === undefined) throw new Error(`Lipseste id-ul ${field}`);
  return id;
}
