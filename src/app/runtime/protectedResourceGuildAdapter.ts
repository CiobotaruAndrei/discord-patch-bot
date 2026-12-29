"use strict";

import type { OwnStructureChanges } from "./ownStructureChanges.js";
import { waitFor } from "../../shared/wait.js";
import { PROCESSED_AUDIT_ENTRY_LIMIT, rememberBounded } from "../../shared/boundedMemory.js";
import type { ProtectedResourceGuild } from "../../features/protected-resources/protectedResourceRuntime.js";
import { recordOf } from "../../shared/unknownValues.js";
import { asyncMethodOf, callMethod } from "../../shared/objectMethods.js";
import { botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { mayHaveChanged, readAuditEntries, type AuditEntry } from "../../shared/auditLogReading.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";
import { channelCreatePayload, channelEditPayload, roleEditPayload } from "../../features/protected-resources/resourceSnapshotPayload.js";

const AUDIT_WINDOW_MS = 60_000;
const AUDIT_AMBIGUITY_MS = 2_000;
const AUDIT_RETRY_DELAYS_MS = [0, 1_000, 2_000] as const;

interface AuditCorrelationDeps {
  now?: () => number;
  processedAuditEntries?: Set<string>;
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
  const wait = correlation.wait ?? waitFor;

  function collectCandidates(resourceId: string, events: readonly number[], moment: number, changedField: string | undefined): Promise<AuditEntry[]> {
    return readAuditEntries(guild, events, eventTime, entry =>
      entry.targetId === resourceId
      && mayHaveChanged(entry, changedField)
      && entry.createdTimestamp >= moment - AUDIT_WINDOW_MS
      && !(entry.id !== null && processedAuditEntries.has(entry.id))).catch(() => []);
  }

  async function findAuditActor(resourceId: string, events: readonly number[], changedField?: string): Promise<string | null> {
    let candidates: AuditEntry[] = [];
    for (const delayMs of AUDIT_RETRY_DELAYS_MS) {
      if (delayMs > 0) await wait(delayMs);
      candidates = await collectCandidates(resourceId, events, now(), changedField);
      if (candidates.length > 0) break;
    }
    if (candidates.length === 0) return null;

    const moment = now();
    candidates.sort((left, right) =>
      Math.abs(moment - left.createdTimestamp) - Math.abs(moment - right.createdTimestamp));

    const closest = candidates[0];
    const rival = candidates.find(entry =>
      entry.executorId !== closest.executorId
      && Math.abs(entry.createdTimestamp - closest.createdTimestamp) <= AUDIT_AMBIGUITY_MS);
    if (rival) return null;

    if (closest.id !== null) {
      if (correlation.claimAuditEntry) {
        const fresh = await correlation.claimAuditEntry(guildId, closest.id).catch(() => true);
        if (!fresh) return null;
      }
      rememberBounded(processedAuditEntries, closest.id, PROCESSED_AUDIT_ENTRY_LIMIT);
    }
    return closest.executorId;
  }

  return {
    id: guildId,
    ownerId: identifierAt(guild, "ownerId"),
    selfBotId: identifier(fieldAt(guild, "members", "me", "id")),
    everyoneRoleId: everyoneRoleId(guild) ?? "",
    botHighestRolePosition: botHighestRolePosition(guild),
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
      return true;
    },
    async restoreRole(resourceId, snapshot) {
      const edit = asyncMethodOf(callMethod(fieldAt(guild, "roles", "cache"), "get", resourceId), "edit");
      if (!edit) return false;
      await edit(roleEditPayload(snapshot));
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
      const recreatedId = create ? identifierAt(await create(roleEditPayload(snapshot)), "id") : null;
      if (recreatedId) ownChanges.remember("roleCreate", recreatedId);
      return recreatedId;
    }
  };
}
