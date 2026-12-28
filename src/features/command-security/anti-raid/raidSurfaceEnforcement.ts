"use strict";

import { tr } from "../../../shared/language/botLanguage.js";

const RAID_SURFACES = ["protected-resource", "server-structure", "webhook"] as const;
type RaidSurface = (typeof RAID_SURFACES)[number];

type RaidSurfaceAction = "correct-now" | "defer-to-recovery";

interface RaidSurfacePolicy {
  onChange: RaidSurfaceAction;
  onDelete: RaidSurfaceAction;
  refreshBaseline: false;
}

const POLICIES: Record<RaidSurface, RaidSurfacePolicy> = {
  "protected-resource": { onChange: "correct-now", onDelete: "defer-to-recovery", refreshBaseline: false },
  "server-structure": { onChange: "correct-now", onDelete: "correct-now", refreshBaseline: false },
  webhook: { onChange: "correct-now", onDelete: "correct-now", refreshBaseline: false }
};
export function correctsDuringRaid(surface: RaidSurface, kind: "change" | "delete"): boolean {
  const policy = POLICIES[surface];
  return (kind === "delete" ? policy.onDelete : policy.onChange) === "correct-now";
}
export function describeRaidCorrection(surface: RaidSurface, kind: "change" | "delete"): string {
  if (!correctsDuringRaid(surface, kind)) {
    return tr`Resursa ramane inregistrata pentru recovery: recrearea in timpul raidului ar intra in conflict cu planul de restaurare.`;
  }
  return surface === "protected-resource"
    ? tr`Modificarea a fost corectata imediat din snapshotul de dinaintea raidului, fara sa avanseze baseline-ul.`
    : tr`Modificarea a fost corectata imediat, fara sa avanseze baseline-ul.`;
}
