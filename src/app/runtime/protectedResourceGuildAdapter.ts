"use strict";

import type { ProtectedResourceGuild } from "../../features/command-security/guards/protectedResourceRuntime.js";
import { recordOf } from "../../shared/unknownValues.js";
import { asyncMethodOf, callMethod } from "../../shared/objectMethods.js";
import { auditEntriesIn, botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt, type AuditEntry } from "../../shared/discordGuildReading.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";
import { channelCreatePayload, channelEditPayload, roleEditPayload } from "../../features/command-security/anti-raid/resourceSnapshotPayload.js";

const AUDIT_WINDOW_MS = 60_000;
const AUDIT_AMBIGUITY_MS = 2_000;
const AUDIT_RETRY_DELAYS_MS = [0, 1_000, 2_000] as const;
const MAX_PROCESSED_AUDIT_ENTRIES = 500;

export interface AuditCorrelationDeps {
  now?: () => number;
  processedAuditEntries?: Set<string>;
  claimAuditEntry?: (guildId: string, entryId: string) => Promise<boolean>;
  wait?: (ms: number) => Promise<void>;
}

export function adaptProtectedResourceGuild(
  guild: unknown,
  guildId: string,
  now: () => number = Date.now,
  processedAuditEntries: Set<string> = new Set(),
  correlation: AuditCorrelationDeps = {}
): ProtectedResourceGuild {
  const fetchAuditLogs = asyncMethodOf(guild, "fetchAuditLogs");
  const wait = correlation.wait ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));

  async function collectCandidates(resourceId: string, events: readonly number[], moment: number): Promise<AuditEntry[]> {
    if (!fetchAuditLogs) return [];
    const cutoff = moment - AUDIT_WINDOW_MS;
    const candidates: AuditEntry[] = [];

    for (const type of events.length > 0 ? events : [undefined]) {
      const payload = await fetchAuditLogs(type === undefined ? { limit: 25 } : { type, limit: 25 }).catch(() => null);
      for (const entry of auditEntriesIn(payload)) {
        if (entry.targetId !== resourceId || entry.createdTimestamp < cutoff) continue;
        if (entry.id !== null && processedAuditEntries.has(entry.id)) continue;
        candidates.push(entry);
      }
    }
    return candidates;
  }

  async function findAuditActor(resourceId: string, events: readonly number[]): Promise<string | null> {
    if (!fetchAuditLogs) return null;

    let candidates: AuditEntry[] = [];
    for (const delayMs of AUDIT_RETRY_DELAYS_MS) {
      if (delayMs > 0) await wait(delayMs);
      candidates = await collectCandidates(resourceId, events, now());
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
      if (processedAuditEntries.size >= MAX_PROCESSED_AUDIT_ENTRIES) processedAuditEntries.clear();
      processedAuditEntries.add(closest.id);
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
      return create ? identifierAt(await create(channelCreatePayload(snapshot)), "id") : null;
    },
    async recreateRole(snapshot) {
      const create = asyncMethodOf(recordOf(guild).roles, "create");
      return create ? identifierAt(await create(roleEditPayload(snapshot)), "id") : null;
    }
  };
}
