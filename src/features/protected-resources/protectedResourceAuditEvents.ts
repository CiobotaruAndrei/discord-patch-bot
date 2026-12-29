"use strict";

import { AuditLogEvent } from "discord.js";

import type { AuditEntry } from "../../shared/auditLogReading.js";
import { textOf } from "../../shared/unknownValues.js";
import type { ProtectedResourceType } from "./protectedResourceTypes.js";
import type { ResourceChangeAction } from "../resource-state/resourceState.js";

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

export function mayHaveCaused(entry: AuditEntry, actions: readonly ResourceChangeAction[]): boolean {
  if (actions.length === 0 || actions.includes("delete") || !entry.changes || entry.changes.length === 0) return true;
  return entry.changes.some(change => {
    const field = textOf(change.key);
    const action = ACTION_BY_FIELD.get(field);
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
