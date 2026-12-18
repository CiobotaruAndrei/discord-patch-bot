export function moduleContext<T>(stub: Record<string, unknown>): Record<string, unknown> & T {
  return stub as Record<string, unknown> & T;
}

export function everyKeyContext<T>(valueFor: (key: string) => unknown): Record<string, unknown> & T {
  return moduleContext<T>(new Proxy<Record<string, unknown>>({}, {
    get: (_target, key) => (typeof key === "string" ? valueFor(key) : undefined),
    has: () => true
  }));
}
