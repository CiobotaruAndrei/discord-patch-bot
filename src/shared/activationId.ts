const SEPARATOR = "-";

export function buildActivationId(startedAt: number, randomPart: string): string {
  return `${startedAt.toString(36)}${SEPARATOR}${randomPart}`;
}

export function activationStartedAt(activationId: string, now: number): number | null {
  const separatorAt = activationId.indexOf(SEPARATOR);
  if (separatorAt <= 0) return null;
  const startedAt = Number.parseInt(activationId.slice(0, separatorAt), 36);
  return Number.isSafeInteger(startedAt) && startedAt <= now ? startedAt : null;
}
