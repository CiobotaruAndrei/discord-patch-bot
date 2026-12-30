import { withPermissionChange } from "../resource-state/permissionChange.js";
import { acceptActions, diffSnapshot, type ProtectedOverwrite, type ProtectedResourceSnapshot, type ResourceChangeAction } from "../resource-state/resourceState.js";

export interface MissedChangeStep {
  about: string;
  before: ProtectedResourceSnapshot;
}

function changedOverwrites(saved: readonly ProtectedOverwrite[], live: readonly ProtectedOverwrite[]): string[] {
  const values = (overwrites: readonly ProtectedOverwrite[]) => new Map(overwrites.map(({ id, type, allow, deny }) => [id, `${type}:${allow}:${deny}`]));
  const [before, after] = [values(saved), values(live)];
  return [...new Set([...before.keys(), ...after.keys()])].filter(id => before.get(id) !== after.get(id));
}

export function missedChangeSteps(saved: ProtectedResourceSnapshot, live: ProtectedResourceSnapshot): MissedChangeStep[] {
  const actions = diffSnapshot(saved, live);
  const undoing = (action: ResourceChangeAction): ProtectedResourceSnapshot => acceptActions(saved, live, actions.filter(other => other !== action));
  return actions.flatMap((action): MissedChangeStep[] => {
    if (action !== "permissions") return [{ about: action, before: undoing(action) }];
    const steps = changedOverwrites(saved.overwrites, live.overwrites).map(id => ({
      about: `permissions:${id}`,
      before: {
        ...live,
        overwrites: [...live.overwrites.filter(overwrite => overwrite.id !== id), ...saved.overwrites.filter(overwrite => overwrite.id === id)]
          .sort((left, right) => left.id.localeCompare(right.id))
      }
    }));
    return saved.permissions === live.permissions ? steps : [...steps, { about: action, before: { ...live, permissions: saved.permissions } }];
  });
}

export function withStepAccepted(
  saved: ProtectedResourceSnapshot,
  before: ProtectedResourceSnapshot,
  live: ProtectedResourceSnapshot,
  actions: readonly ResourceChangeAction[]
): ProtectedResourceSnapshot {
  const accepted = acceptActions(saved, live, actions.filter(action => action !== "permissions"));
  return actions.includes("permissions") ? withPermissionChange(accepted, before, live) : accepted;
}
