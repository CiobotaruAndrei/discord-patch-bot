"use strict";

import { timeNow } from "../../shared/clock.js";
import type { OwnStructureChanges } from "./ownStructureChanges.js";
import { PROCESSED_AUDIT_ENTRY_LIMIT, rememberBounded } from "../../shared/boundedMemory.js";
import type { ProtectedResourceGuild } from "../../features/protected-resources/protectedResourceRuntime.js";
import { callMethod } from "../../shared/objectMethods.js";
import { botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { findChangeAuthor } from "../../shared/changeAuthor.js";
import { createStructureRestorer } from "./structureRestorer.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";
import { mayHaveCaused } from "../../features/resource-state/changeEvidence.js";
import { captureSnapshot, type ProtectedResourceSnapshot, type ResourceChangeAction } from "../../features/resource-state/resourceState.js";
import { msg, translated } from "../../shared/language/botLanguage.js";

const RESTORE_REASON = msg("Protectie resurse: resursa protejata este readusa la starea salvata");

interface AuditCorrelationDeps {
  claimAuditEntry?: (guildId: string, entryId: string) => Promise<boolean>;
  wait?: (ms: number) => Promise<void>;
}

export function adaptProtectedResourceGuild(
  guild: unknown,
  guildId: string,
  ownChanges: OwnStructureChanges,
  eventTime: number = timeNow(),
  processedAuditEntries: Set<string> = new Set(),
  correlation: AuditCorrelationDeps = {}
): ProtectedResourceGuild {
  const restorer = createStructureRestorer(guild, ownChanges, () => translated(RESTORE_REASON));

  async function findAuditActor(resourceId: string, events: readonly number[], actions: readonly ResourceChangeAction[] = [], after: ProtectedResourceSnapshot | null = null, before: ProtectedResourceSnapshot | null = null): Promise<string | null> {
    const author = await findChangeAuthor({
      guild, types: events, eventTime, wait: correlation.wait,
      concerns: entry => entry.targetId === resourceId
        && mayHaveCaused(entry, actions, after, before)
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
    eventTime,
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
    restoredState: resourceId => ownChanges.restoredState(resourceId),
    resolveActor: actorId => resolveSanctionActor(guild, actorId),
    hasChannel: channelId => Boolean(callMethod(fieldAt(guild, "channels", "cache"), "get", channelId)),
    restoreChannel: restorer.restoreChannel,
    restoreRole: restorer.restoreRole,
    recreateChannel: restorer.recreateChannel,
    refillCategory: (deletedId, categoryId) => restorer.refillCategory(deletedId, eventTime, categoryId),
    recreateRole: restorer.recreateRole
  };
}
