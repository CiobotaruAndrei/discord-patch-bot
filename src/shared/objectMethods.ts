import { isRecord, recordOf } from "./unknownValues.js";

export function callMethod(target: unknown, name: PropertyKey, ...args: readonly unknown[]): unknown {
  if (typeof target !== "object" || target === null) return undefined;
  const method: unknown = Reflect.get(target, name);
  if (typeof method !== "function") return undefined;
  const result: unknown = Reflect.apply(method, target, args);
  return result;
}

export function hasMethod(target: unknown, name: PropertyKey): boolean {
  return typeof target === "object" && target !== null && typeof Reflect.get(target, name) === "function";
}

export type AsyncMethod = (...args: readonly unknown[]) => Promise<unknown>;

export function asyncMethodOf(target: unknown, name: PropertyKey): AsyncMethod | null {
  return hasMethod(target, name) ? async (...args) => callMethod(target, name, ...args) : null;
}

function drain(iterator: unknown): unknown[] {
  const items: unknown[] = [];
  for (let step = recordOf(callMethod(iterator, "next")); "done" in step && step.done !== true; step = recordOf(callMethod(iterator, "next"))) {
    items.push(step.value);
  }
  return items;
}

export function itemsIn(source: unknown): unknown[] {
  if (Array.isArray(source)) {
    const items: readonly unknown[] = source;
    return [...items];
  }
  if (hasMethod(source, "values")) {
    const values = callMethod(source, "values");
    return hasMethod(values, "next") ? drain(values) : itemsIn(values);
  }
  return drain(callMethod(source, Symbol.iterator)).map(item => Array.isArray(item) && item.length === 2 ? item[1] : item);
}

export function recordsInCollection(source: unknown): Record<string, unknown>[] {
  return itemsIn(source).filter(isRecord);
}
