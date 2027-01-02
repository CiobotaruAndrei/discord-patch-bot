import { type FailureLog } from "../../shared/failureLog.js";
import { identifierAt } from "../../shared/discordGuildReading.js";
import type { ProtectedResourceSnapshot } from "../resource-state/resourceState.js";
import { madeByOwner, partMadeByOwner, webhooksDeletedByOwner } from "./ownerChangeProof.js";
import type { PermittedChange, RememberPermittedChange } from "./permittedChanges.js";

type ResourceKind = "channel" | "role";

export interface ObservedChange {
  guildId: string;
  guild: unknown;
  resourceId: string;
  at: number;
  wait?: (milliseconds: number) => Promise<void>;
}

export interface PermittedChangeMemory {
  remember: RememberPermittedChange;
  created: (kind: ResourceKind, change: ObservedChange, state: ProtectedResourceSnapshot) => Promise<void>;
  updated: (kind: ResourceKind, change: ObservedChange, before: ProtectedResourceSnapshot, after: ProtectedResourceSnapshot) => Promise<void>;
  deleted: (kind: ResourceKind, change: ObservedChange) => Promise<void>;
  webhooksChanged: (change: ObservedChange) => Promise<void>;
}

export function createPermittedChangeMemory(
  readSettings: (guildId: string) => Promise<{ antiRaidEnabled?: boolean } | null>,
  save: (guildId: string, change: PermittedChange) => Promise<void>,
  failures: FailureLog
): PermittedChangeMemory {
  const needed = async (guildId: string): Promise<boolean> => (await readSettings(guildId))?.antiRaidEnabled === true;
  const searchFor = (change: ObservedChange) => ({ ...change, failures, ownerId: identifierAt(change.guild, "ownerId") });

  async function wholeResource(kind: ResourceKind, action: "created" | "deleted", change: ObservedChange, after: ProtectedResourceSnapshot | null): Promise<void> {
    if (!await needed(change.guildId) || !await madeByOwner(searchFor(change), kind, action)) return;
    await save(change.guildId, { at: new Date(change.at), kind, resourceId: change.resourceId, before: null, after });
  }

  return {
    async remember(guildId, change) {
      if (await needed(guildId)) await save(guildId, change);
    },
    created: (kind, change, state) => wholeResource(kind, "created", change, state),
    deleted: (kind, change) => wholeResource(kind, "deleted", change, null),
    async updated(kind, change, before, after) {
      if (!await needed(change.guildId)) return;
      const own = await partMadeByOwner(searchFor(change), kind, before, after);
      if (own) await save(change.guildId, { at: new Date(change.at), kind, resourceId: change.resourceId, before, after: own });
    },
    async webhooksChanged(change) {
      if (!await needed(change.guildId)) return;
      for (const resourceId of await webhooksDeletedByOwner(searchFor(change))) {
        await save(change.guildId, { at: new Date(change.at), kind: "webhook", resourceId, before: null, after: null });
      }
    }
  };
}
