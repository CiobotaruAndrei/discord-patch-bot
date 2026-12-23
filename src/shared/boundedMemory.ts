export const PROCESSED_AUDIT_ENTRY_LIMIT = 500;

export function rememberBounded<T>(memory: Set<T>, value: T, limit: number): void {
  memory.delete(value);
  memory.add(value);
  for (const oldest of memory) {
    if (memory.size <= limit) return;
    memory.delete(oldest);
  }
}
