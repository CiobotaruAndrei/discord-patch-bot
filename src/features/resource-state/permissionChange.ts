import type { ProtectedOverwrite, ProtectedResourceSnapshot } from "./resourceState.js";

type PermissionState = Pick<ProtectedResourceSnapshot, "permissions" | "overwrites">;

function changedBits(kept: string, before: string, after: string): string {
  const [previous, next] = [BigInt(before), BigInt(after)];
  return String((BigInt(kept) & ~(previous & ~next)) | (next & ~previous));
}

const addedBits = (before: string, after: string): bigint => BigInt(after) & ~BigInt(before);

function withoutBits(kept: string, removed: bigint): string {
  return String(BigInt(kept) & ~removed);
}

function withOverwriteChanges(
  kept: readonly ProtectedOverwrite[],
  before: readonly ProtectedOverwrite[],
  after: readonly ProtectedOverwrite[]
): ProtectedOverwrite[] {
  const [previous, next] = [overwritesById(before), overwritesById(after)];
  const result = overwritesById(kept);
  for (const id of previous.keys()) if (!next.has(id)) result.delete(id);
  for (const [id, entry] of next) {
    const earlier = previous.get(id);
    if (earlier?.allow === entry.allow && earlier.deny === entry.deny) continue;
    const base = result.get(id);
    const [oldAllow, oldDeny] = [earlier?.allow ?? "0", earlier?.deny ?? "0"];
    result.set(id, {
      ...entry,
      allow: withoutBits(changedBits(base?.allow ?? "0", oldAllow, entry.allow), addedBits(oldDeny, entry.deny)),
      deny: withoutBits(changedBits(base?.deny ?? "0", oldDeny, entry.deny), addedBits(oldAllow, entry.allow))
    });
  }
  return [...result.values()].sort((left, right) => left.id.localeCompare(right.id));
}

export function overwritesById(entries: readonly ProtectedOverwrite[]): Map<string, ProtectedOverwrite> {
  return new Map(entries.map(entry => [entry.id, entry]));
}

export function withPermissionChange<State extends PermissionState>(kept: State, before: PermissionState, after: PermissionState): State {
  return {
    ...kept,
    permissions: after.permissions === null ? kept.permissions : changedBits(kept.permissions ?? "0", before.permissions ?? "0", after.permissions),
    overwrites: withOverwriteChanges(kept.overwrites, before.overwrites, after.overwrites)
  };
}
