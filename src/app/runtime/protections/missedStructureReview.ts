import { createFailureLog } from "../../../shared/failureLog.js";
import { AuditLogEvent } from "discord.js";

import { trackChanges } from "../../../features/change-review/handledChanges.js";
import { createRaidSnapshotRepository } from "../../../features/anti-raid/raidSnapshotRepository.js";
import { captureSnapshot } from "../../../features/resource-state/resourceState.js";
import type { StructureChangeKind } from "../../../features/server-structure/serverStructureActions.js";
import type { ServerStructureGuardRuntime } from "../../../features/server-structure/serverStructureGuardRuntime.js";
import { rollbackFailed, type StructureRollbackOutcome } from "../../../features/server-structure/serverStructureRollback.js";
import { readAuditEntriesSince, type AuditEntry } from "../../../shared/auditLogReading.js";
import { timeNow } from "../../../shared/clock.js";
import { fieldAt, identifierAt } from "../../../shared/discordGuildReading.js";
import { callMethod } from "../../../shared/objectMethods.js";
import { recordOf, textOf } from "../../../shared/unknownValues.js";
import type { ObservedResource } from "../observedStructureChanges.js";
import { adaptStructureGuardGuild } from "../serverStructureGuildAdapter.js";
import type { ProtectionContext } from "./protectionContext.js";

const KIND_BY_EVENT: ReadonlyMap<number, StructureChangeKind> = new Map<number, StructureChangeKind>([
  [AuditLogEvent.ChannelCreate, "channelCreate"],
  [AuditLogEvent.ChannelDelete, "channelDelete"],
  [AuditLogEvent.RoleCreate, "roleCreate"],
  [AuditLogEvent.RoleDelete, "roleDelete"]
]);
const INTEGRATION_LEFT_EVENTS = [AuditLogEvent.MemberKick, AuditLogEvent.MemberBanAdd, AuditLogEvent.IntegrationDelete];
const WITH_INTEGRATION_MS = 5_000;
const ROLLBACK_RETRY_MS = 60 * 60_000;

interface StructureEntry extends AuditEntry {
  id: string;
  executorId: string;
  targetId: string;
  kind: StructureChangeKind;
}

function structureEntries(entries: readonly AuditEntry[]): StructureEntry[] {
  return entries.flatMap(entry => {
    const kind = KIND_BY_EVENT.get(entry.type ?? 0);
    const { id, executorId, targetId } = entry;
    return kind && id && executorId && targetId ? [{ ...entry, id, executorId, targetId, kind }] : [];
  }).sort((left, right) => left.createdTimestamp - right.createdTimestamp);
}

function nameIn(entry: AuditEntry): string {
  return (entry.changes ?? []).reduce((name, change) => change.key === "name" ? textOf(change.old, textOf(change.new)) : name, "");
}

export function createMissedStructureReview(context: ProtectionContext, guard: ServerStructureGuardRuntime) {
  const { guildOf, handledChanges, observedStructureChanges, ownStructureChanges, protectedResources } = context;
  const raidSnapshots = createRaidSnapshotRepository(context.mongo.RaidSnapshotModel);

  const failedSince = new Map<string, number>();

  async function savedResource(guildId: string, { kind, targetId }: StructureEntry): Promise<ObservedResource | null> {
    const seen = observedStructureChanges.deleted(targetId);
    if (seen) return seen;
    const baseline = (await raidSnapshots.readBaseline(guildId))?.snapshot;
    if (kind === "roleDelete") {
      const role = baseline?.roles.find(candidate => candidate.roleId === targetId);
      return role ? { managed: role.managed, state: captureSnapshot(role) } : null;
    }
    const channel = baseline?.channels.find(candidate => candidate.channelId === targetId);
    return channel ? { managed: false, state: { ...captureSnapshot({ ...channel, type: channel.channelType }), overwrites: channel.overwrites } } : null;
  }

  async function leftWithIntegration(guild: unknown, entry: StructureEntry, since: number): Promise<boolean> {
    if (!callMethod(fieldAt(guild, "members", "cache"), "get", entry.executorId)) return true;
    const departures = await Promise.all(INTEGRATION_LEFT_EVENTS.map(type => readAuditEntriesSince(guild, type, since)));
    return departures.flat().some(departure => departure.executorId === entry.executorId && Math.abs(departure.createdTimestamp - entry.createdTimestamp) <= WITH_INTEGRATION_MS);
  }

  const failures = createFailureLog(context.mongo.logger, "STRUCTURE_GUARD");

  return async (guildId: string, since: number, until: number): Promise<boolean> => {
    const guild = guildOf(guildId);
    const selfBotId = identifierAt(fieldAt(guild, "members", "me"), "id");
    const entries = structureEntries((await Promise.all([...KIND_BY_EVENT.keys()].map(type => readAuditEntriesSince(guild, type, since)))).flat());
    const settled = await handledChanges.settled(guildId, entries.map(({ id }) => id));
    const waiting = entries.filter(entry => entry.createdTimestamp <= until && entry.executorId !== selfBotId && !settled.has(entry.id));
    if (waiting.length === 0) return true;
    const protectedIds = new Set((await protectedResources.list(guildId)).map(({ resourceId }) => resourceId));

    const reversals = new Set<string>();
    const revertedByBot = (entry: StructureEntry): StructureRollbackOutcome | null => {
      const created = entry.kind === "channelCreate" || entry.kind === "roleCreate";
      const opposite = { channelCreate: "channelDelete", channelDelete: "channelCreate", roleCreate: "roleDelete", roleDelete: "roleCreate" }[entry.kind];
      const reversal = entries.find(candidate => candidate.executorId === selfBotId && !reversals.has(candidate.id) && candidate.kind === opposite && candidate.createdTimestamp >= entry.createdTimestamp
        && (created ? candidate.targetId === entry.targetId : nameIn(candidate) === nameIn(entry)));
      if (reversal) reversals.add(reversal.id);
      return reversal ? {
        operation: created ? "remove-created" : "recreate-deleted", attempted: true, reverted: true, verified: true, recreatedId: created ? null : reversal.targetId, reason: null
      } : null;
    };

    let complete = true;
    for (const entry of waiting) {
      const { kind, targetId } = entry;
      const failedAt = failedSince.get(entry.id);
      if (observedStructureChanges.isBeingReviewed(kind, targetId)) { complete = false; continue; }
      if (protectedIds.has(targetId)) continue;
      const deleted = kind === "channelDelete" || kind === "roleDelete";
      const live = callMethod(fieldAt(guild, kind === "roleCreate" || kind === "roleDelete" ? "roles" : "channels", "cache"), "get", targetId);
      const reverted = revertedByBot(entry);
      const saved = deleted ? await savedResource(guildId, entry) : null;
      const undoneByAuthor = entries.some(other => other !== entry && other.targetId === targetId && other.executorId === entry.executorId && !settled.has(other.id));
      const nothingLeft = undoneByAuthor || (!deleted && !live && !reverted);
      const managed = saved?.managed ?? recordOf(live).managed === true;
      const byIntegration = managed || (kind === "roleDelete" && !saved && !reverted && await leftWithIntegration(guild, entry, since));
      if (!nothingLeft && !byIntegration) {
        const adapted = adaptStructureGuardGuild(guild, guildId, ownStructureChanges, failures, entry.createdTimestamp);
        const outcome = await guard.reviewMissedChange(adapted, {
          kind, resourceId: targetId, snapshot: saved?.state ?? null, reverted, reported: failedAt !== undefined,
          author: { executorId: entry.executorId, entryId: entry.id, madeAt: entry.createdTimestamp, settled: false }
        });
        if (outcome.kind === "guard-unavailable") { complete = false; continue; }
        if (outcome.kind === "sanctioned" && rollbackFailed(outcome.rollback) && timeNow() - (failedAt ?? timeNow()) < ROLLBACK_RETRY_MS) {
          failedSince.set(entry.id, failedAt ?? timeNow());
          complete = false;
          continue;
        }
      }
      failedSince.delete(entry.id);
      const tracker = trackChanges(handledChanges, guildId);
      tracker.found(entry.id);
      await tracker.settle();
    }
    return complete;
  };
}
