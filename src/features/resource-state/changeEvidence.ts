import { AuditLogEvent } from "discord.js";

import { newValueOf, sameAuditValue, type AuditEntry } from "../../shared/auditLogReading.js";
import { textOf } from "../../shared/unknownValues.js";
import type { ProtectedOverwrite, ProtectedResourceSnapshot, ResourceChangeAction } from "./resourceState.js";

const ACTION_BY_FIELD: ReadonlyMap<string, ResourceChangeAction> = new Map<string, ResourceChangeAction>([
  ["name", "rename"],
  ["parent_id", "move"],
  ["position", "reposition"],
  ["permissions", "permissions"],
  ["permissions_new", "permissions"]
]);
const UNPROTECTED_FIELDS: ReadonlySet<string> = new Set([
  "topic", "nsfw", "rate_limit_per_user", "bitrate", "user_limit", "color", "colors", "hoist", "mentionable", "icon_hash", "unicode_emoji"
]);
const OVERWRITE_EVENTS: readonly number[] = [
  AuditLogEvent.ChannelOverwriteUpdate, AuditLogEvent.ChannelOverwriteCreate, AuditLogEvent.ChannelOverwriteDelete
];

function ledToOtherState(field: string, result: unknown, after: ProtectedResourceSnapshot | null): boolean {
  if (!after || result === undefined) return false;
  switch (field) {
    case "name": return !sameAuditValue(result, after.name);
    case "parent_id": return !sameAuditValue(result, after.parentId);
    case "permissions":
    case "permissions_new": return after.permissions !== null && !sameAuditValue(result, after.permissions);
    default: return false;
  }
}

function ledToOverwrite(entry: AuditEntry, after: ProtectedResourceSnapshot | null, before: ProtectedResourceSnapshot | null): boolean {
  const id = entry.overwriteId;
  if (!after || id === null) return true;
  const overwriteIn = (state: ProtectedResourceSnapshot): ProtectedOverwrite | undefined => state.overwrites.find(overwrite => overwrite.id === id);
  const current = overwriteIn(after);
  const previous = before ? overwriteIn(before) : null;
  if (previous !== null && previous?.allow === current?.allow && previous?.deny === current?.deny) return false;
  if (entry.type === AuditLogEvent.ChannelOverwriteDelete || !current) return entry.type === AuditLogEvent.ChannelOverwriteDelete && !current;
  return [["allow", current.allow], ["deny", current.deny]].every(([key, value]) => {
    const set = newValueOf(entry, key);
    return !set || set.value === undefined || sameAuditValue(set.value, value);
  });
}

export function mayHaveCaused(
  entry: AuditEntry,
  actions: readonly ResourceChangeAction[],
  after: ProtectedResourceSnapshot | null = null,
  before: ProtectedResourceSnapshot | null = null
): boolean {
  if (actions.length === 0 || actions.includes("delete")) return true;
  if (entry.type !== null && OVERWRITE_EVENTS.includes(entry.type)) return ledToOverwrite(entry, after, before);
  if (!entry.changes || entry.changes.length === 0) return true;
  return entry.changes.some(change => {
    const field = textOf(change.key);
    const action = ACTION_BY_FIELD.get(field);
    if (ledToOtherState(field, change.new, after)) return false;
    return action ? actions.includes(action) : !UNPROTECTED_FIELDS.has(field);
  });
}

export function startedFrom(entry: AuditEntry, before: ProtectedResourceSnapshot): boolean {
  const overwrite = before.overwrites.find(candidate => candidate.id === entry.overwriteId);
  const known = new Map<string, unknown>([
    ["name", before.name], ["parent_id", before.parentId], ["permissions", before.permissions], ["permissions_new", before.permissions],
    ["allow", overwrite?.allow], ["deny", overwrite?.deny]
  ]);
  const changes = (entry.changes ?? []).filter(change => known.has(textOf(change.key)) && change.old !== undefined);
  return changes.length > 0 && changes.every(change => sameAuditValue(change.old, known.get(textOf(change.key))));
}

export function auditEventsFor(type: "channel" | "category" | "role", actions: readonly ResourceChangeAction[]): number[] {
  const isRole = type === "role";
  const events = actions.flatMap((action): readonly number[] => {
    if (action === "delete") return [isRole ? AuditLogEvent.RoleDelete : AuditLogEvent.ChannelDelete];
    if (isRole) return [AuditLogEvent.RoleUpdate];
    return action === "permissions" ? [...OVERWRITE_EVENTS, AuditLogEvent.ChannelUpdate] : [AuditLogEvent.ChannelUpdate];
  });
  return [...new Set(events)];
}
