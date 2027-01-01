import { fieldOf } from "./unknownValues.js";

export function textFrom(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString();
  if (typeof value !== "object" || value === null) return "";
  const convert = fieldOf(value, "toString");
  if (typeof convert !== "function" || convert === Object.prototype.toString) return "";
  const text: unknown = Reflect.apply(convert, value, []);
  return typeof text === "string" ? text : "";
}

export function numberFrom(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  if (value instanceof Date) return value.getTime();
  const text = typeof value === "boolean" ? "" : textFrom(value).trim();
  return text === "" ? Number.NaN : Number(text);
}

export function describeValue(value: unknown): string {
  const text = textFrom(value);
  if (text !== "" || typeof value === "string") return text;
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  return typeof value === "object" ? `{${Object.keys(value).join(", ")}}` : typeof value;
}
