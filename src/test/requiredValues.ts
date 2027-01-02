import { describeValue, numberFrom, textFrom } from "../shared/plainValues.js";

export function requiredText(value: unknown): string {
  const text = textFrom(value);
  if (text === "" && value !== "") throw new Error(`Testul astepta un text, nu ${describeValue(value)}`);
  return text;
}

export function requiredNumber(value: unknown): number {
  const number = numberFrom(value);
  if (Number.isNaN(number)) throw new Error(`Testul astepta un numar, nu ${describeValue(value)}`);
  return number;
}

export function requiredDate(value: unknown): Date {
  if (!(value instanceof Date)) throw new Error(`Testul astepta o data, nu ${describeValue(value)}`);
  return value;
}
