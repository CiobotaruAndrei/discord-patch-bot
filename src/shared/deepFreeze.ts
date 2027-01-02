export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

function freezeContent(value: unknown): void {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return;
  Object.freeze(value);
  const contents: unknown[] = Object.values(value);
  contents.forEach(freezeContent);
}

export function deepFreeze<T>(value: T): T {
  freezeContent(value);
  return value;
}
