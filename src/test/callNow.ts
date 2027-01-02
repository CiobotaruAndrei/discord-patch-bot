import { callMethod } from "../shared/objectMethods.js";

export function callNow(target: unknown, name: string, ...args: readonly unknown[]): void {
  if (callMethod(target, name, ...args) instanceof Promise) throw new Error(`${name} raspunde mai tarziu, deci trebuie asteptat`);
}
