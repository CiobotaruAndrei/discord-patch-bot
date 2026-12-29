"use strict";

import type { OwnStructureChanges } from "./ownStructureChanges.js";
import { PROCESSED_AUDIT_ENTRY_LIMIT, rememberBounded } from "../../shared/boundedMemory.js";
import type { ProtectedResourceGuild } from "../../features/protected-resources/protectedResourceRuntime.js";
import { recordOf } from "../../shared/unknownValues.js";
import { asyncMethodOf, callMethod } from "../../shared/objectMethods.js";
import { botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { findChangeAuthor } from "../../shared/changeAuthor.js";
import { returnChannelToPlace, rolePlace } from "./listPosition.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";
import { mayHaveCaused } from "../../features/protected-resources/protectedResourceAuditEvents.js";
import type { ResourceChangeAction } from "../../features/protected-resources/protectedResourceTypes.js";
import { channelCreatePayload, channelEditPayload, roleEditPayload } from "../../features/protected-resources/resourceSnapshotPayload.js";

interface AuditCorrelationDeps {
  claimAuditEntry?: (guildId: string, entryId: string) => Promise<boolean>;
  wait?: (ms: number) => Promise<void>;
}

export function adaptProtectedResourceGuild(
  guild: unknown,
  guildId: string,
  ownChanges: OwnStructureChanges,
  now: () => number = Date.now,
  processedAuditEntries: Set<string> = new Set(),
  correlation: AuditCorrelationDeps = {}
): ProtectedResourceGuild {
  const eventTime = now();

  async function findAuditActor(resourceId: string, events: readonly number[], actions: readonly ResourceChangeAction[] = []): Promise<string | null> {
    const author = await findChangeAuthor({
      guild, types: events, eventTime, wait: correlation.wait,
      concerns: entry => entry.targetId === resourceId
        && mayHaveCaused(entry, actions)
        && !(entry.id !== null && processedAuditEntries.has(entry.id))
    });
    if (author && author.id !== null) {
      const fresh = correlation.claimAuditEntry
        ? await correlation.claimAuditEntry(guildId, author.id).catch(() => true)
        : true;
      if (!fresh) return null;
      rememberBounded(processedAuditEntries, author.id, PROCESSED_AUDIT_ENTRY_LIMIT);
    }
    return author?.executorId ?? null;
  }

  return {
    id: guildId,
    ownerId: identifierAt(guild, "ownerId"),
    selfBotId: identifier(fieldAt(guild, "members", "me", "id")),
    everyoneRoleId: everyoneRoleId(guild) ?? "",
    get botHighestRolePosition() { return botHighestRolePosition(guild); },
    findAuditActor,
    async resolveActor(actorId) {
      const actor = await resolveSanctionActor(guild, actorId);
      return actor ? { id: actorId, ...actor } : null;
    },
    hasChannel: channelId => Boolean(callMethod(fieldAt(guild, "channels", "cache"), "get", channelId)),
    async restoreChannel(resourceId, snapshot) {
      const edit = asyncMethodOf(callMethod(fieldAt(guild, "channels", "cache"), "get", resourceId), "edit");
      if (!edit) return false;
      await edit(channelEditPayload(snapshot));
      return returnChannelToPlace(guild, resourceId, snapshot.position);
    },
    async restoreRole(resourceId, snapshot) {
      const edit = asyncMethodOf(callMethod(fieldAt(guild, "roles", "cache"), "get", resourceId), "edit");
      if (!edit) return false;
      await edit(roleEditPayload(snapshot, saved => rolePlace(guild, saved, resourceId)));
      return true;
    },
    async recreateChannel(snapshot) {
      const create = asyncMethodOf(recordOf(guild).channels, "create");
      const recreatedId = create ? identifierAt(await create(channelCreatePayload(snapshot)), "id") : null;
      if (recreatedId) ownChanges.remember("channelCreate", recreatedId);
      return recreatedId;
    },
    async recreateRole(snapshot) {
      const create = asyncMethodOf(recordOf(guild).roles, "create");
      const recreatedId = create ? identifierAt(await create(roleEditPayload(snapshot, saved => rolePlace(guild, saved))), "id") : null;
      if (recreatedId) ownChanges.remember("roleCreate", recreatedId);
      return recreatedId;
    }
  };
}
