export async function importDefault(specifier: string): Promise<unknown> {
  const loaded: unknown = await import(specifier);
  return typeof loaded === "object" && loaded !== null ? Reflect.get(loaded, "default") : undefined;
}
