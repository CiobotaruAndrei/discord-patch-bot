import type { ProtectedOverwrite, ProtectedResourceSnapshot } from "./protectedResourceTypes.js";

type PermissionState = Pick<ProtectedResourceSnapshot, "permissions" | "overwrites">;

function changedBits(kept: string, before: string, after: string): string {
  const [previous, next] = [BigInt(before), BigInt(after)];
  return String((BigInt(kept) & ~(previous & ~next)) | (next & ~previous));
}

function withOverwriteChanges(
  kept: readonly ProtectedOverwrite[],
  before: readonly ProtectedOverwrite[],
  after: readonly ProtectedOverwrite[]
): ProtectedOverwrite[] {
  const [previous, next] = [before, after].map(entries => new Map(entries.map(entry => [entry.id, entry])));
  const result = new Map(kept.map(entry => [entry.id, entry]));
  for (const id of previous.keys()) if (!next.has(id)) result.delete(id);
  for (const [id, entry] of next) {
    const earlier = previous.get(id);
    if (earlier?.allow === entry.allow && earlier.deny === entry.deny) continue;
    const base = result.get(id);
    result.set(id, {
      ...entry,
      allow: changedBits(base?.allow ?? "0", earlier?.allow ?? "0", entry.allow),
      deny: changedBits(base?.deny ?? "0", earlier?.deny ?? "0", entry.deny)
    });
  }
  return [...result.values()].sort((left, right) => left.id.localeCompare(right.id));
}

export function withPermissionChange<State extends PermissionState>(kept: State, before: PermissionState, after: PermissionState): State {
  return {
    ...kept,
    permissions: after.permissions === null ? kept.permissions : changedBits(kept.permissions ?? "0", before.permissions ?? "0", after.permissions),
    overwrites: withOverwriteChanges(kept.overwrites, before.overwrites, after.overwrites)
  };
}
