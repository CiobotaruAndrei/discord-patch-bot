"use strict";

import { waitFor } from "../../shared/wait.js";
import { asyncMethodOf, callMethod } from "../../shared/objectMethods.js";
import { botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { readAuditEntries } from "../../shared/auditLogReading.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";
import { channelCreatePayload, roleEditPayload } from "../../features/protected-resources/resourceSnapshotPayload.js";

import { forgetOwnStructureChange, isOwnStructureChange, rememberOwnStructureChange } from "./ownStructureChanges.js";

import type { StructureGuardGuild } from "../../features/server-structure/serverStructureGuardRuntime.js";
import type { StructureChangeKind } from "../../features/server-structure/serverStructureActions.js";

const AUDIT_WINDOW_MS = 60_000;
const AUDIT_RETRY_DELAYS_MS = [0, 1_000, 2_000] as const;

const AUDIT_EVENT_BY_KIND: Record<StructureChangeKind, number> = {
  channelCreate: 10,
  channelDelete: 12,
  roleCreate: 30,
  roleDelete: 32
};

function cachedResource(guild: unknown, kind: StructureChangeKind, resourceId: string): unknown {
  const manager = kind === "roleCreate" || kind === "roleDelete" ? "roles" : "channels";
  return callMethod(fieldAt(guild, manager, "cache"), "get", resourceId);
}

export function adaptStructureGuardGuild(
  guild: unknown,
  now: () => number = Date.now,
  wait: (ms: number) => Promise<void> = waitFor
): StructureGuardGuild | null {
  const id = identifierAt(guild, "id");
  if (!id) return null;
  const eventTime = now();
  const selfBotId = identifier(fieldAt(guild, "members", "me", "id"));

  return {
    id,
    ownerId: identifierAt(guild, "ownerId"),
    selfBotId,
    botHighestRolePosition: botHighestRolePosition(guild),
    everyoneRoleId: everyoneRoleId(guild) ?? "",
    async findStructureActor(kind, resourceId) {
      for (const delayMs of AUDIT_RETRY_DELAYS_MS) {
        if (delayMs > 0) await wait(delayMs);
        if (isOwnStructureChange(kind, resourceId)) return selfBotId;
        const cutoff = now() - AUDIT_WINDOW_MS;
        const entries = await readAuditEntries(guild, [AUDIT_EVENT_BY_KIND[kind]], eventTime, entry =>
          entry.targetId === resourceId && entry.createdTimestamp >= cutoff && entry.executorId !== null).catch(() => []);
        const [latest] = entries.sort((left, right) => right.createdTimestamp - left.createdTimestamp);
        if (latest) return latest.executorId;
      }
      return null;
    },
    async resolveActor(actorId) {
      return resolveSanctionActor(guild, actorId);
    },
    async removeCreatedResource(kind, resourceId, reason) {
      const remove = asyncMethodOf(cachedResource(guild, kind, resourceId), "delete");
      if (!remove) return false;
      const deletion = kind === "roleCreate" ? "roleDelete" : "channelDelete";
      rememberOwnStructureChange(deletion, resourceId);
      try {
        await remove(reason);
      } catch (error: unknown) {
        forgetOwnStructureChange(deletion, resourceId);
        throw error;
      }
      return true;
    },
    async recreateDeletedResource(kind, snapshot) {
      const isRole = kind === "roleDelete";
      const create = asyncMethodOf(fieldAt(guild, isRole ? "roles" : "channels"), "create");
      if (!create) return null;
      const recreatedId = identifierAt(await create(isRole ? roleEditPayload(snapshot) : channelCreatePayload(snapshot)), "id");
      if (recreatedId) rememberOwnStructureChange(isRole ? "roleCreate" : "channelCreate", recreatedId);
      return recreatedId;
    },
    async resourceExists(kind, resourceId) {
      return Boolean(cachedResource(guild, kind, resourceId));
    }
  };
}
