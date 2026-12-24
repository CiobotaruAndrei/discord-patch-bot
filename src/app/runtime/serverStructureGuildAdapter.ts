"use strict";

import { asyncMethodOf, callMethod } from "../../shared/objectMethods.js";
import { AUDIT_LOG_PAGE_SIZE, auditEntriesIn, botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";
import { channelCreatePayload, roleEditPayload } from "../../features/command-security/anti-raid/resourceSnapshotPayload.js";

import type { StructureGuardGuild } from "../../features/command-security/guards/serverStructureGuardRuntime.js";
import type { StructureChangeKind } from "../../features/command-security/guards/serverStructureActions.js";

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
  wait: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms))
): StructureGuardGuild | null {
  const id = identifierAt(guild, "id");
  if (!id) return null;

  return {
    id,
    ownerId: identifierAt(guild, "ownerId"),
    selfBotId: identifier(fieldAt(guild, "members", "me", "id")),
    botHighestRolePosition: botHighestRolePosition(guild),
    everyoneRoleId: everyoneRoleId(guild) ?? "",
    async findStructureActor(kind, resourceId) {
      const fetchAuditLogs = asyncMethodOf(guild, "fetchAuditLogs");
      if (!fetchAuditLogs) return null;
      const type = AUDIT_EVENT_BY_KIND[kind];
      for (const delayMs of AUDIT_RETRY_DELAYS_MS) {
        if (delayMs > 0) await wait(delayMs);
        const payload = await fetchAuditLogs({ type, limit: AUDIT_LOG_PAGE_SIZE }).catch(() => null);
        const cutoff = now() - AUDIT_WINDOW_MS;
        let best: { id: string; at: number } | null = null;
        for (const entry of auditEntriesIn(payload)) {
          if (entry.targetId !== resourceId || entry.createdTimestamp < cutoff || !entry.executorId) continue;
          if (!best || entry.createdTimestamp > best.at) best = { id: entry.executorId, at: entry.createdTimestamp };
        }
        if (best) return best.id;
      }
      return null;
    },
    async resolveActor(actorId) {
      return resolveSanctionActor(guild, actorId);
    },
    async removeCreatedResource(kind, resourceId, reason) {
      const remove = asyncMethodOf(cachedResource(guild, kind, resourceId), "delete");
      if (!remove) return false;
      await remove(reason);
      return true;
    },
    async recreateDeletedResource(kind, snapshot) {
      const isRole = kind === "roleDelete";
      const create = asyncMethodOf(fieldAt(guild, isRole ? "roles" : "channels"), "create");
      if (!create) return null;
      return identifierAt(await create(isRole ? roleEditPayload(snapshot) : channelCreatePayload(snapshot)), "id");
    },
    async resourceExists(kind, resourceId) {
      return Boolean(cachedResource(guild, kind, resourceId));
    }
  };
}
