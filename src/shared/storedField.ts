export function storedField<Path extends string>(path: Path, value: unknown): { [Stored in Path]?: unknown } {
  const field: { [Stored in Path]?: unknown } = {};
  field[path] = value;
  return field;
}
