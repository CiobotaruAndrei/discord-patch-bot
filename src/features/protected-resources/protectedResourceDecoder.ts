import { booleanOrNull, dateOrNull, memberOf, numberOrNull, recordOf, recordsIn, textOf, textOrNull, textsIn } from "../../shared/unknownValues.js";
import { PREVIOUS_ACCESS } from "./protectedResourcePrevention.js";
import { PROTECTED_RESOURCE_TYPES } from "./protectedResourceTypes.js";
import type { ProtectedOverwrite, ProtectedResourceRecord, ProtectedResourceSnapshot } from "./protectedResourceTypes.js";

function decodeOverwrite(entry: Record<string, unknown>): ProtectedOverwrite[] {
  const id = textOf(entry.id);
  if (!id) return [];
  return [{ id, type: numberOrNull(entry.type) ?? 0, allow: textOf(entry.allow, "0"), deny: textOf(entry.deny, "0") }];
}

function decodeResourceSnapshot(value: unknown): ProtectedResourceSnapshot {
  const stored = recordOf(value);
  return {
    name: textOf(stored.name),
    position: numberOrNull(stored.position),
    parentId: textOrNull(stored.parentId),
    topic: textOrNull(stored.topic),
    nsfw: booleanOrNull(stored.nsfw),
    rateLimitPerUser: numberOrNull(stored.rateLimitPerUser),
    bitrate: numberOrNull(stored.bitrate),
    userLimit: numberOrNull(stored.userLimit),
    channelType: numberOrNull(stored.channelType),
    permissions: textOrNull(stored.permissions),
    color: numberOrNull(stored.color),
    hoist: booleanOrNull(stored.hoist),
    mentionable: booleanOrNull(stored.mentionable),
    overwrites: recordsIn(stored.overwrites).flatMap(decodeOverwrite)
  };
}

export function decodeProtectedResource(document: Record<string, unknown> | null): ProtectedResourceRecord | null {
  if (!document) return null;
  const type = memberOf(PROTECTED_RESOURCE_TYPES, document.type);
  const resourceId = textOf(document.resourceId);
  const guildId = textOf(document.guildId);
  const addedAt = dateOrNull(document.addedAt);
  if (!type || !resourceId || !guildId || !addedAt) return null;
  return {
    _id: textOf(document._id),
    guildId,
    resourceId,
    type,
    addedBy: textOf(document.addedBy),
    addedAt,
    snapshot: decodeResourceSnapshot(document.snapshot),
    snapshotAt: dateOrNull(document.snapshotAt) ?? addedAt,
    degraded: document.degraded === true,
    degradedReasons: textsIn(document.degradedReasons),
    preventionApplied: document.preventionApplied === true,
    preventionTargets: recordsIn(document.preventionTargets).flatMap(entry => {
      const id = textOf(entry.id);
      const previous = memberOf(PREVIOUS_ACCESS, entry.previous);
      return id && previous ? [{ id, previous }] : [];
    }),
    lastRestoredAt: dateOrNull(document.lastRestoredAt),
    recreatedFromId: textOrNull(document.recreatedFromId),
    deletedDuringRaidAt: dateOrNull(document.deletedDuringRaidAt),
    ownerInterventionAt: dateOrNull(document.ownerInterventionAt)
  };
}
