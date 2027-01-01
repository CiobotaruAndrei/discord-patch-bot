export function itemAt<T>(list: readonly T[], index: number): T {
  for (const item of list.slice(Math.max(index, 0), index + 1)) return item;
  throw new Error(`Lista are ${list.length} elemente, deci nu exista unul la pozitia ${index}`);
}

export function entryAt<T>(record: Readonly<Record<string, T>>, key: string): T {
  const entry = Object.hasOwn(record, key) ? record[key] : undefined;
  if (entry === undefined) throw new Error(`Lipseste "${key}"; exista doar: ${Object.keys(record).join(", ") || "nimic"}`);
  return entry;
}

export function firstTwo<T>(list: readonly T[]): [T, T] {
  return [itemAt(list, 0), itemAt(list, 1)];
}

export function firstThree<T>(list: readonly T[]): [T, T, T] {
  return [itemAt(list, 0), itemAt(list, 1), itemAt(list, 2)];
}
