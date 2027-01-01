import { textFrom } from "../../shared/plainValues.js";

export interface ActiveGameBaselinePlan {
  newlyActive: ReadonlySet<string>;
  confirmedNow: readonly string[];
  next: string[];
  changed: boolean;
}

export function planActiveGameBaseline(
  stored: unknown,
  activeKeys: readonly string[],
  confirmedKeys: ReadonlySet<string>
): ActiveGameBaselinePlan {
  const active = Array.from(new Set(activeKeys.map(textFrom)));
  if (!Array.isArray(stored)) return { newlyActive: new Set(), confirmedNow: [], next: active, changed: true };
  const baselined = new Set(stored.map(textFrom));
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
