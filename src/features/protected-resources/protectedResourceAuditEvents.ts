"use strict";

import { AuditLogEvent } from "discord.js";

import type { AuditEntry } from "../../shared/auditLogReading.js";
import { textOf, textOrNull } from "../../shared/unknownValues.js";
import type { ProtectedResourceType } from "./protectedResourceTypes.js";
import type { ProtectedResourceSnapshot, ResourceChangeAction } from "../resource-state/resourceState.js";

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

function ledToOtherState(field: string, result: unknown, after: ProtectedResourceSnapshot | null): boolean {
  if (!after || result === undefined) return false;
  if (field === "name") return result !== after.name;
  return field === "parent_id" && textOrNull(result) !== after.parentId;
}

export function mayHaveCaused(entry: AuditEntry, actions: readonly ResourceChangeAction[], after: ProtectedResourceSnapshot | null = null): boolean {
  if (actions.length === 0 || actions.includes("delete") || !entry.changes || entry.changes.length === 0) return true;
  return entry.changes.some(change => {
    const field = textOf(change.key);
    const action = ACTION_BY_FIELD.get(field);
    if (ledToOtherState(field, change.new, after)) return false;
    return action ? actions.includes(action) : !UNPROTECTED_FIELDS.has(field);
  });
}

export function auditEventsFor(
  type: ProtectedResourceType,
  actions: readonly ResourceChangeAction[]
): number[] {
  const events = new Set<number>();
  const isRole = type === "role";

  for (const action of actions) {
    if (action === "delete") {
      events.add(isRole ? AuditLogEvent.RoleDelete : AuditLogEvent.ChannelDelete);
      continue;
    }
    if (action === "permissions" && !isRole) {
      events.add(AuditLogEvent.ChannelOverwriteUpdate);
      events.add(AuditLogEvent.ChannelOverwriteCreate);
      events.add(AuditLogEvent.ChannelOverwriteDelete);
      events.add(AuditLogEvent.ChannelUpdate);
      continue;
    }
    events.add(isRole ? AuditLogEvent.RoleUpdate : AuditLogEvent.ChannelUpdate);
  }

  return [...events];
}
