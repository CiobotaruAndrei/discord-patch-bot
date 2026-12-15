export async function importDefault(specifier: string): Promise<unknown> {
  const loaded: unknown = await import(specifier);
  return typeof loaded === "object" && loaded !== null ? Reflect.get(loaded, "default") : undefined;
}

export function stringPredicateExport(loaded: unknown, name: string): (input: string) => boolean {
  const exported: unknown = typeof loaded === "object" && loaded !== null ? Reflect.get(loaded, name) : undefined;
  if (typeof exported !== "function") throw new Error(`${name} nu e exportat ca functie`);
  return input => {
    const result: unknown = Reflect.apply(exported, undefined, [input]);
    if (typeof result !== "boolean") throw new Error(`${name} trebuie sa intoarca boolean`);
    return result;
  };
}
