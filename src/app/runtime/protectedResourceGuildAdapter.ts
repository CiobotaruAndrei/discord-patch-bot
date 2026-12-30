"use strict";

import { type FailureLog } from "../../shared/failureLog.js";
import { AuditLogEvent } from "discord.js";

import { timeNow } from "../../shared/clock.js";
import type { OwnStructureChanges } from "./ownStructureChanges.js";
import { PROCESSED_AUDIT_ENTRY_LIMIT, rememberBounded } from "../../shared/boundedMemory.js";
import type { ProtectedResourceType } from "../../features/protected-resources/protectedResourceTypes.js";
import type { ProtectedResourceGuild } from "../../features/protected-resources/protectedResourceRuntime.js";
import { callMethod } from "../../shared/objectMethods.js";
import { botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { findChangeAuthor, findMissedChangeAuthor, foundAuthor, type FoundAuthor, type MissedChangeSearch } from "../../shared/changeAuthor.js";
import { createStructureRestorer } from "./structureRestorer.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";
import type { ChangeTracker } from "../../features/change-review/handledChanges.js";
import { readAuditEntriesSince, type AuditEntry } from "../../shared/auditLogReading.js";
import { mayHaveCaused, startedFrom } from "../../features/resource-state/changeEvidence.js";
import { captureSnapshot, type ProtectedResourceSnapshot, type ResourceChangeAction } from "../../features/resource-state/resourceState.js";
import { msg, translated } from "../../shared/language/botLanguage.js";

const RESTORE_REASON = msg("Protectie resurse: resursa protejata este readusa la starea salvata");

interface AuditCorrelationDeps {
  claimAuditEntry?: (guildId: string, entryId: string) => Promise<boolean>;
  wait?: (ms: number) => Promise<void>;
  tracker?: ChangeTracker;
  missed?: MissedChangeSearch;
}

function movedToPosition(entry: AuditEntry, position: number | null): boolean {
  return entry.changes?.some(change => change.key === "position" && change.new === position) ?? false;
}

export function adaptProtectedResourceGuild(
  guild: unknown,
  guildId: string,
  ownChanges: OwnStructureChanges,
  failures: FailureLog,
  eventTime: number = timeNow(),
  processedAuditEntries: Set<string> = new Set(),
  correlation: AuditCorrelationDeps = {}
): ProtectedResourceGuild {
  const restorer = createStructureRestorer(guild, ownChanges, () => translated(RESTORE_REASON), failures);

  async function findAuditActor(resourceId: string, events: readonly number[], actions: readonly ResourceChangeAction[] = [], after: ProtectedResourceSnapshot | null = null, before: ProtectedResourceSnapshot | null = null): Promise<FoundAuthor | null> {
    if (correlation.missed) {
      const onlyMoved = after !== null && actions.every(action => action === "reposition") && actions.length > 0;
      const author = await findMissedChangeAuthor({
        guild, types: events, wait: correlation.wait,
        concerns: entry => entry.targetId === resourceId && mayHaveCaused(entry, actions, after, before) && (!onlyMoved || movedToPosition(entry, after.position))
      }, correlation.missed);
      correlation.tracker?.found(author?.entryId ?? null);
      return author;
    }
    const author = await findChangeAuthor({
      guild, types: events, eventTime, wait: correlation.wait,
      isExactChange: entry => before !== null && startedFrom(entry, before),
      concerns: entry => entry.targetId === resourceId
        && mayHaveCaused(entry, actions, after, before)
        && !(entry.id !== null && processedAuditEntries.has(entry.id))
    });
    if (author && author.id !== null) {
      const fresh = correlation.claimAuditEntry
        ? await correlation.claimAuditEntry(guildId, author.id).catch(failures.instead("correlation.claimAuditEntry", true, guildId))
        : true;
      if (!fresh) return null;
      rememberBounded(processedAuditEntries, author.id, PROCESSED_AUDIT_ENTRY_LIMIT);
      correlation.tracker?.found(author.id);
    }
    return foundAuthor(author);
  }

  return {
    eventTime,
    reviewsMissedChange: correlation.missed !== undefined,
    id: guildId,
    ownerId: identifierAt(guild, "ownerId"),
    selfBotId: identifier(fieldAt(guild, "members", "me", "id")),
    everyoneRoleId: everyoneRoleId(guild) ?? "",
    get botHighestRolePosition() { return botHighestRolePosition(guild); },
    findAuditActor,
    liveState(resourceId) {
      const live = callMethod(fieldAt(guild, "channels", "cache"), "get", resourceId) ?? callMethod(fieldAt(guild, "roles", "cache"), "get", resourceId);
      return live ? captureSnapshot(live) : null;
    },
    ...(correlation.missed ? {
      async recreatedBefore(type: ProtectedResourceType, name: string, deletedAt: number) {
        const selfBotId = identifier(fieldAt(guild, "members", "me", "id"));
        const entries = await readAuditEntriesSince(guild, type === "role" ? AuditLogEvent.RoleCreate : AuditLogEvent.ChannelCreate, deletedAt);
        return entries.flatMap(({ executorId, targetId, changes }) => executorId === selfBotId && targetId
          && changes?.some(change => change.key === "name" && change.new === name)
          && callMethod(fieldAt(guild, type === "role" ? "roles" : "channels", "cache"), "get", targetId) ? [targetId] : []);
      }
    } : {}),
    restoredState: resourceId => ownChanges.restoredState(resourceId),
    resolveActor: actorId => resolveSanctionActor(guild, actorId),
    hasChannel: channelId => Boolean(callMethod(fieldAt(guild, "channels", "cache"), "get", channelId)),
    hasRole: roleId => Boolean(callMethod(fieldAt(guild, "roles", "cache"), "get", roleId)),
    restoreChannel: restorer.restoreChannel,
    restoreRole: restorer.restoreRole,
    recreateChannel: restorer.recreateChannel,
    refillCategory: (deletedId, categoryId) => restorer.refillCategory(deletedId, eventTime, categoryId),
    recreateRole: restorer.recreateRole
  };
}
