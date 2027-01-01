"use strict";

import { type FailureLog } from "../../shared/failureLog.js";
import { timeNow } from "../../shared/clock.js";
import { callMethod } from "../../shared/objectMethods.js";
import { botHighestRolePosition, everyoneRoleId, fieldAt, identifier, identifierAt } from "../../shared/discordGuildReading.js";
import { findChangeAuthor, foundAuthor } from "../../shared/changeAuthor.js";
import { createStructureRestorer } from "./structureRestorer.js";
import { resolveSanctionActor } from "./sanctionActorAdapter.js";
import { translated } from "../../shared/language/botLanguage.js";

import type { ChangeTracker } from "../../features/change-review/handledChanges.js";
import type { OwnStructureChanges } from "./ownStructureChanges.js";

import { UNAPPROVED_STRUCTURE_REASON, type StructureGuardGuild } from "../../features/server-structure/serverStructureGuardRuntime.js";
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
  id: string,
  ownChanges: OwnStructureChanges,
  failures: FailureLog,
  eventTime: number = timeNow(),
  wait?: (ms: number) => Promise<void>,
  tracker?: ChangeTracker
): StructureGuardGuild {
  const restorer = createStructureRestorer(guild, ownChanges, () => translated(UNAPPROVED_STRUCTURE_REASON), failures);
  const selfBotId = identifier(fieldAt(guild, "members", "me", "id"));

  return {
    id,
    ownerId: identifierAt(guild, "ownerId"),
    selfBotId,
    changedAt: eventTime,
    get botHighestRolePosition() { return botHighestRolePosition(guild); },
    everyoneRoleId: everyoneRoleId(guild) ?? "",
    async findStructureActor(kind, resourceId) {
      const isOwnChange = (): boolean => ownChanges.includes(kind, resourceId);
      const author = await findChangeAuthor({
        guild, types: [AUDIT_EVENT_BY_KIND[kind]], eventTime, wait, isAlreadyKnown: isOwnChange, concerns: entry => entry.targetId === resourceId
      });
      if (isOwnChange()) return selfBotId === null ? null : { executorId: selfBotId, entryId: null, madeAt: eventTime, settled: false };
      tracker?.found(author?.id ?? null);
      return foundAuthor(author);
    },
    async resolveActor(actorId) {
      return resolveSanctionActor(guild, actorId);
    },
    removeCreatedResource: (kind, resourceId, reason) => restorer.remove(kind === "roleCreate" ? "role" : "channel", resourceId, reason),
    recreateDeletedResource: async (kind, snapshot) => kind === "roleDelete"
      ? (await restorer.recreateRole(snapshot)).roleId
      : restorer.recreateChannel(snapshot),
    refillCategory: (deletedId, categoryId) => restorer.refillCategory(deletedId, eventTime, categoryId),
    async resourceExists(kind, resourceId) {
      return Boolean(cachedResource(guild, kind, resourceId));
    }
  };
}
