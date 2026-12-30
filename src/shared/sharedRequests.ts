export type SharedRequests<T> = (key: string, start: () => Promise<T>) => Promise<T>;

export function createSharedRequests<T>(onShared?: (key: string) => void): SharedRequests<T> {
  const running = new Map<string, Promise<T>>();

  return function request(key, start) {
    const existing = running.get(key);
    if (existing) {
      onShared?.(key);
      return existing;
    }
    const own = start().finally(() => { running.delete(key); });
    running.set(key, own);
    return own;
  };
}
