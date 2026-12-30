import type { HandledChanges } from "../../features/change-review/handledChanges.js";

export function handledChangesInMemory(): HandledChanges & { settledIds: Set<string> } {
  const claimed = new Set<string>();
  const settledIds = new Set<string>();
  return {
    settledIds,
    async claim(_guildId, entryId) {
      const fresh = !claimed.has(entryId);
      claimed.add(entryId);
      return fresh;
    },
    async settle(_guildId, entryIds) { for (const entryId of entryIds) settledIds.add(entryId); },
    async settled(_guildId, entryIds) { return new Set(entryIds.filter(entryId => settledIds.has(entryId))); }
  };
}
