export function literalValue<T>(operand: unknown): T | undefined {
  return operand && typeof operand === "object" ? (operand as { $literal?: T }).$literal : undefined;
}
