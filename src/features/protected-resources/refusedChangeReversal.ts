import { withPermissionChange } from "../resource-state/permissionChange.js";
import { acceptActions, diffSnapshot, type ProtectedResourceSnapshot, type ResourceChangeAction } from "../resource-state/resourceState.js";

const JUDGED_BY_LATER_EVENT: ReadonlySet<ResourceChangeAction> = new Set<ResourceChangeAction>(["rename", "move"]);

export function withRefusedUndone(
  saved: ProtectedResourceSnapshot,
  refused: ProtectedResourceSnapshot,
  current: ProtectedResourceSnapshot,
  actions: readonly ResourceChangeAction[]
): ProtectedResourceSnapshot {
  const changedAgain = diffSnapshot(refused, current).filter(action => JUDGED_BY_LATER_EVENT.has(action));
  const undone = acceptActions(current, saved, actions.filter(action => action !== "permissions" && !changedAgain.includes(action)));
  const target = acceptActions(undone, current, []);
  return actions.includes("permissions") ? withPermissionChange(target, refused, saved) : target;
}
