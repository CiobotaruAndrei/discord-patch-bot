"use strict";

import { asyncMethodOf, callMethod } from "../../shared/objectMethods.js";
import { botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { findChangeAuthor } from "../../shared/changeAuthor.js";
import { rolePlace } from "./listPosition.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";
import { channelCreatePayload, roleEditPayload } from "../../features/protected-resources/resourceSnapshotPayload.js";

import type { OwnStructureChanges } from "./ownStructureChanges.js";

import type { StructureGuardGuild } from "../../features/server-structure/serverStructureGuardRuntime.js";
import type { StructureChangeKind } from "../../features/server-structure/serverStructureActions.js";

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
  ownChanges: OwnStructureChanges,
  now: () => number = Date.now,
  wait?: (ms: number) => Promise<void>
): StructureGuardGuild | null {
  const id = identifierAt(guild, "id");
  if (!id) return null;
  const eventTime = now();
  const selfBotId = identifier(fieldAt(guild, "members", "me", "id"));

  return {
    id,
    ownerId: identifierAt(guild, "ownerId"),
    selfBotId,
    get botHighestRolePosition() { return botHighestRolePosition(guild); },
    everyoneRoleId: everyoneRoleId(guild) ?? "",
    async findStructureActor(kind, resourceId) {
      const isOwnChange = (): boolean => ownChanges.includes(kind, resourceId);
      const author = await findChangeAuthor({
        guild, types: [AUDIT_EVENT_BY_KIND[kind]], eventTime, wait, isAlreadyKnown: isOwnChange, concerns: entry => entry.targetId === resourceId
      });
      return isOwnChange() ? selfBotId : author?.executorId ?? null;
    },
    async resolveActor(actorId) {
      return resolveSanctionActor(guild, actorId);
    },
    async removeCreatedResource(kind, resourceId, reason) {
      const remove = asyncMethodOf(cachedResource(guild, kind, resourceId), "delete");
      if (!remove) return false;
      const deletion = kind === "roleCreate" ? "roleDelete" : "channelDelete";
      ownChanges.remember(deletion, resourceId);
      try {
        await remove(reason);
      } catch (error: unknown) {
        ownChanges.forget(deletion, resourceId);
        throw error;
      }
      return true;
    },
    async recreateDeletedResource(kind, snapshot) {
      const isRole = kind === "roleDelete";
      const create = asyncMethodOf(fieldAt(guild, isRole ? "roles" : "channels"), "create");
      if (!create) return null;
      const recreatedId = identifierAt(await create(isRole ? roleEditPayload(snapshot, saved => rolePlace(guild, saved)) : channelCreatePayload(snapshot)), "id");
      if (recreatedId) ownChanges.remember(isRole ? "roleCreate" : "channelCreate", recreatedId);
      return recreatedId;
    },
    async resourceExists(kind, resourceId) {
      return Boolean(cachedResource(guild, kind, resourceId));
    }
  };
}
