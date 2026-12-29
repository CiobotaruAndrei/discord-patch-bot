import { dateOrNull, memberOf, recordsIn, textOf, textOrNull, textsIn } from "../../shared/unknownValues.js";
import { decodeResourceSnapshot } from "../resource-state/resourceStateDecoder.js";
import { PREVIOUS_ACCESS } from "./protectedResourcePrevention.js";
import { PROTECTED_RESOURCE_TYPES } from "./protectedResourceTypes.js";
import type { ProtectedResourceRecord } from "./protectedResourceTypes.js";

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
