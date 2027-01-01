const MAX_TRACKED_LABELS = 64;

export function normalizeCoverageGapLabel(format: string): string | undefined {
  const trimmed = format.trim().toLowerCase().replace(/[^a-z0-9 -]/g, "");
  if (trimmed.length === 0 || trimmed.length > 32) return undefined;
  return trimmed.replace(/\s+/g, "_");
}

export function countCoverageGap(totals: Record<string, number>, label: string): void {
  const key = normalizeCoverageGapLabel(label);
  if (key === undefined) return;
  const counted = Object.hasOwn(totals, key) ? totals[key] : undefined;
  if (counted === undefined && Object.keys(totals).length >= MAX_TRACKED_LABELS) return;
  totals[key] = (counted ?? 0) + 1;
}
