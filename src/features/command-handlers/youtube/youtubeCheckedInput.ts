import { errorMessage } from "../../../shared/errors.js";

export type CheckedInput<T> = { valid: true; value: T } | { valid: false; problem: string };

export function checkedInput<T>(check: () => T): CheckedInput<T> {
  try {
    return { valid: true, value: check() };
  } catch (error: unknown) {
    return { valid: false, problem: errorMessage(error) };
  }
}
