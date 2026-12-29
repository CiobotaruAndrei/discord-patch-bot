import { dateOrNull, memberOf, numberOrNull, recordOf, recordsIn, textOf, textOrNull } from "../../shared/unknownValues.js";
import { decodeResourceSnapshot } from "../resource-state/resourceStateDecoder.js";
import { PERMITTED_CHANGE_KINDS, type PermittedChange } from "./permittedChanges.js";
import { emptyProtections, RAID_SNAPSHOT_VERSION, RECOVERY_OPERATION_KINDS, RECOVERY_STATUSES } from "./raidSnapshotTypes.js";

import type {
  RaidSnapshot,
  RecoveryOperation,
  ResourceRemap,
  SnapshotChannel,
  SnapshotInvite,
  SnapshotOverwrite,
  SnapshotProtections,
  SnapshotRole,
  SnapshotWebhook
} from "./raidSnapshotTypes.js";

function decodeOverwrite(entry: Record<string, unknown>): SnapshotOverwrite[] {
  const id = textOf(entry.id);
  const type = numberOrNull(entry.type);
  if (!id || type === null) return [];
  return [{ id, type, allow: textOf(entry.allow, "0"), deny: textOf(entry.deny, "0") }];
}

function decodeChannel(entry: Record<string, unknown>): SnapshotChannel[] {
  const channelId = textOf(entry.channelId);
  const channelType = numberOrNull(entry.channelType);
  if (!channelId || channelType === null) return [];
  return [{
    channelId,
    name: textOf(entry.name),
    channelType,
    parentId: textOrNull(entry.parentId),
    position: numberOrNull(entry.position),
    topic: textOrNull(entry.topic),
    nsfw: typeof entry.nsfw === "boolean" ? entry.nsfw : null,
    rateLimitPerUser: numberOrNull(entry.rateLimitPerUser),
    bitrate: numberOrNull(entry.bitrate),
    userLimit: numberOrNull(entry.userLimit),
    overwrites: recordsIn(entry.overwrites).flatMap(decodeOverwrite)
  }];
}

function decodeRole(entry: Record<string, unknown>): SnapshotRole[] {
  const roleId = textOf(entry.roleId);
  if (!roleId) return [];
  return [{
    roleId,
    name: textOf(entry.name),
    permissions: textOf(entry.permissions, "0"),
    position: numberOrNull(entry.position) ?? 0,
    color: numberOrNull(entry.color),
    hoist: entry.hoist === true,
    mentionable: entry.mentionable === true,
    managed: entry.managed === true
  }];
}

function decodeWebhook(entry: Record<string, unknown>): SnapshotWebhook[] {
  const webhookId = textOf(entry.webhookId);
  const channelId = textOf(entry.channelId);
  return webhookId && channelId ? [{ webhookId, channelId, name: textOf(entry.name), avatar: textOrNull(entry.avatar) }] : [];
}

function decodeInvite(entry: Record<string, unknown>): SnapshotInvite[] {
  const code = textOf(entry.code);
  if (!code) return [];
  return [{
    code,
    channelId: textOrNull(entry.channelId),
    inviterId: textOrNull(entry.inviterId),
    maxAge: numberOrNull(entry.maxAge),
    maxUses: numberOrNull(entry.maxUses),
    temporary: entry.temporary === true
  }];
}

function decodeProtections(value: unknown): SnapshotProtections {
  const stored = recordOf(value);
  const defaults = emptyProtections();
  const flag = (name: keyof SnapshotProtections): boolean => typeof stored[name] === "boolean" ? stored[name] : defaults[name];
  return {
    moderationGuardEnabled: flag("moderationGuardEnabled"),
    antiRaidEnabled: flag("antiRaidEnabled"),
    antiRaidDryRunEnabled: flag("antiRaidDryRunEnabled"),
    threatProtectionEnabled: flag("threatProtectionEnabled"),
    adProtectionEnabled: flag("adProtectionEnabled"),
    newAccountAlertsEnabled: flag("newAccountAlertsEnabled")
  };
}

export function decodeRaidSnapshot(value: unknown, capturedAt: Date): RaidSnapshot {
  const stored = recordOf(value);
  return {
    version: numberOrNull(stored.version) ?? RAID_SNAPSHOT_VERSION,
    capturedAt: dateOrNull(stored.capturedAt) ?? capturedAt,
    channels: recordsIn(stored.channels).flatMap(decodeChannel),
    roles: recordsIn(stored.roles).flatMap(decodeRole),
    webhooks: recordsIn(stored.webhooks).flatMap(decodeWebhook),
    invites: recordsIn(stored.invites).flatMap(decodeInvite),
    protections: decodeProtections(stored.protections)
  };
}

export function decodeRecoveryOperations(value: unknown): RecoveryOperation[] {
  return recordsIn(value).flatMap(entry => {
    const kind = memberOf(RECOVERY_OPERATION_KINDS, entry.kind);
    const resourceId = textOf(entry.resourceId);
    if (!kind || !resourceId) return [];
    return [{
      kind,
      resourceId,
      label: textOf(entry.label),
      status: memberOf(RECOVERY_STATUSES, entry.status) ?? "pending",
      attempts: numberOrNull(entry.attempts) ?? 0,
      detail: textOrNull(entry.detail),
      ...(entry.startedAt instanceof Date ? { startedAt: entry.startedAt } : {})
    }];
  });
}

export function decodePermittedChanges(value: unknown): PermittedChange[] {
  return recordsIn(value).flatMap(entry => {
    const at = dateOrNull(entry.at);
    const kind = memberOf(PERMITTED_CHANGE_KINDS, entry.kind);
    const resourceId = textOf(entry.resourceId);
    if (!at || !kind || !resourceId) return [];
    return [{
      at, kind, resourceId,
      before: entry.before ? decodeResourceSnapshot(entry.before) : null,
      after: entry.after ? decodeResourceSnapshot(entry.after) : null
    }];
  });
}

export function decodeRemaps(value: unknown): ResourceRemap[] {
  return recordsIn(value).flatMap(entry => {
    const previousId = textOf(entry.previousId);
    const nextId = textOf(entry.nextId);
    return previousId && nextId ? [{ previousId, nextId }] : [];
  });
}
