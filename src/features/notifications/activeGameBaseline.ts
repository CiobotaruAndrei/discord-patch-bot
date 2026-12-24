export interface ActiveGameBaselinePlan {
  newlyActive: ReadonlySet<string>;
  confirmedNow: readonly string[];
  next: string[];
  changed: boolean;
}

export function updateRebaseline(): { updatesBaselinedGames: never[]; pendingUpdates: Record<string, never> } {
  return { updatesBaselinedGames: [], pendingUpdates: {} };
}

export function dlcRebaseline(): { dlcBaselinedGames: never[] } {
  return { dlcBaselinedGames: [] };
}

export function planActiveGameBaseline(
  stored: unknown,
  activeKeys: readonly string[],
  confirmedKeys: ReadonlySet<string>
): ActiveGameBaselinePlan {
  const active = Array.from(new Set(activeKeys.map(String)));
  if (!Array.isArray(stored)) return { newlyActive: new Set(), confirmedNow: [], next: active, changed: true };
  const baselined = new Set(stored.map(String));
  const newlyActive = active.filter(key => !baselined.has(key));
  const confirmedNow = newlyActive.filter(key => confirmedKeys.has(key));
  const next = [...active.filter(key => baselined.has(key)), ...confirmedNow];
  return {
    newlyActive: new Set(newlyActive),
    confirmedNow,
    next,
    changed: confirmedNow.length > 0 || next.length !== baselined.size
  };
}
