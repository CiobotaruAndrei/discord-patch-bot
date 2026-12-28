import {
  booleanOrNull,
  dateOrNull,
  isRecord,
  memberOf,
  numberOrNull,
  optionalFieldsMatch,
  recordOf,
  recordsIn,
  textOf,
  textOrNull,
  textsIn
} from "../../shared/unknownValues.js";
import { AD_REQUEST_STATUSES } from "./guards/adRequestTypes.js";
import { PARTICIPANT_STATES, RAID_STAGES, SANCTION_LADDER } from "./anti-raid/antiRaidIncidentTypes.js";
import { PERMISSION_REQUEST_STATUSES, PERMISSION_REQUEST_TYPES } from "./permissions-and-delegation/permissionRequestTypes.js";
import { PREVIOUS_ACCESS } from "./guards/protectedResourcePrevention.js";
import { PROTECTED_RESOURCE_TYPES } from "./guards/protectedResourceTypes.js";

import type { AdAttemptRecord, AdRequestRecord } from "./guards/adRequestTypes.js";
import type { LockedChannel, LockedChannelAccess, RaidIncidentRecord, RaidParticipant, SanctionStep, TemporaryMute } from "./anti-raid/antiRaidIncidentTypes.js";
import type { PermissionRequestRecord } from "./permissions-and-delegation/permissionRequestTypes.js";
import type { ProtectedOverwrite, ProtectedResourceRecord, ProtectedResourceSnapshot } from "./guards/protectedResourceTypes.js";

type StoredDocument = Record<string, unknown> | null;

const PERMISSION_TEXTS = ["approvedTarget", "approvedAction", "approvedBotId", "botId", "resourceKind", "ownerId", "claimBatchId", "cancelReason"];
const PERMISSION_NUMBERS = ["amount", "approvedAmount", "remainingAmount", "requestedTtlMs"];
const DECISION_DATES = ["respondedAt", "usedAt", "expiresAt"];

function optionalTexts(value: unknown): string[] | undefined {
  return value === undefined || value === null ? undefined : textsIn(value);
}

export function decodePermissionRequest(document: StoredDocument): PermissionRequestRecord | null {
  if (!document) return null;
  const type = memberOf(PERMISSION_REQUEST_TYPES, document.type);
  const status = memberOf(PERMISSION_REQUEST_STATUSES, document.status);
  const requestedAt = dateOrNull(document.requestedAt);
  const id = textOf(document._id);
  const guildId = textOf(document.guildId);
  const requesterId = textOf(document.requesterId);
  if (!id || !guildId || !requesterId || !type || !status || !requestedAt) return null;
  if (!optionalFieldsMatch(document, PERMISSION_TEXTS, textOrNull)
    || !optionalFieldsMatch(document, PERMISSION_NUMBERS, numberOrNull)
    || !optionalFieldsMatch(document, DECISION_DATES, dateOrNull)) return null;
  return {
    _id: id,
    guildId,
    type,
    status,
    requesterId,
    requestedAt,
    reason: textOf(document.reason),
    target: textOf(document.target),
    action: textOf(document.action),
    amount: numberOrNull(document.amount),
    permissions: optionalTexts(document.permissions),
    botId: textOrNull(document.botId),
    approvedBotId: textOrNull(document.approvedBotId),
    approvedTarget: textOrNull(document.approvedTarget),
    approvedAction: textOrNull(document.approvedAction),
    approvedAmount: numberOrNull(document.approvedAmount),
    approvedPermissions: optionalTexts(document.approvedPermissions),
    ownerId: textOrNull(document.ownerId),
    respondedAt: dateOrNull(document.respondedAt),
    usedAt: dateOrNull(document.usedAt),
    expiresAt: dateOrNull(document.expiresAt),
    cancelReason: textOrNull(document.cancelReason),
    claimBatchId: textOrNull(document.claimBatchId),
    remainingAmount: numberOrNull(document.remainingAmount),
    requestedTtlMs: numberOrNull(document.requestedTtlMs),
    resourceKind: textOrNull(document.resourceKind)
  };
}

export function decodeAdRequest(document: StoredDocument): AdRequestRecord | null {
  if (!document) return null;
  const status = memberOf(AD_REQUEST_STATUSES, document.status);
  const requestedAt = dateOrNull(document.requestedAt);
  const id = textOf(document._id);
  const guildId = textOf(document.guildId);
  const requesterId = textOf(document.requesterId);
  if (!id || !guildId || !requesterId || !status || !requestedAt) return null;
  if (!optionalFieldsMatch(document, ["link", "invite", "attachmentUrl", "target", "ownerId"], textOrNull)
    || !optionalFieldsMatch(document, DECISION_DATES, dateOrNull)) return null;
  return {
    _id: id,
    guildId,
    requesterId,
    status,
    requestedAt,
    adText: textOf(document.adText),
    fingerprint: textOf(document.fingerprint),
    link: textOrNull(document.link),
    invite: textOrNull(document.invite),
    attachmentUrl: textOrNull(document.attachmentUrl),
    target: textOrNull(document.target),
    ownerId: textOrNull(document.ownerId),
    respondedAt: dateOrNull(document.respondedAt),
    usedAt: dateOrNull(document.usedAt),
    expiresAt: dateOrNull(document.expiresAt)
  };
}

function decodeAdHistory(value: unknown): AdAttemptRecord["history"] {
  return recordsIn(value).flatMap(entry => {
    const at = dateOrNull(entry.at);
    if (!at) return [];
    const deleted = booleanOrNull(entry.deleted);
    return [{
      at,
      channelId: textOrNull(entry.channelId),
      summary: textOf(entry.summary),
      warned: entry.warned === true,
      ...(deleted === null ? {} : { deleted })
    }];
  });
}

export function decodeAdAttempt(document: StoredDocument): AdAttemptRecord | null {
  if (!document) return null;
  return {
    _id: textOf(document._id),
    guildId: textOf(document.guildId),
    userId: textOf(document.userId),
    strikes: numberOrNull(document.strikes) ?? 0,
    totalDeleted: numberOrNull(document.totalDeleted) ?? 0,
    totalDetected: numberOrNull(document.totalDetected) ?? undefined,
    totalWarns: numberOrNull(document.totalWarns) ?? 0,
    lastAttemptAt: dateOrNull(document.lastAttemptAt),
    lastChannelId: textOrNull(document.lastChannelId),
    history: decodeAdHistory(document.history)
  };
}

function decodeSteps(value: unknown): SanctionStep[] {
  return textsIn(value).flatMap(step => memberOf(SANCTION_LADDER, step) ?? []);
}

function decodeParticipant(entry: Record<string, unknown>, startedAt: Date): RaidParticipant[] {
  const userId = textOf(entry.userId);
  if (!userId) return [];
  return [{
    userId,
    bot: entry.bot === true,
    confirmedAt: dateOrNull(entry.confirmedAt) ?? startedAt,
    state: memberOf(PARTICIPANT_STATES, entry.state) ?? "pending",
    appliedSteps: decodeSteps(entry.appliedSteps),
    failedSteps: decodeSteps(entry.failedSteps),
    lastError: textOrNull(entry.lastError)
  }];
}

function decodeLockedChannelAccess(value: unknown): LockedChannelAccess | null {
  if (!isRecord(value)) return null;
  return {
    threads: isRecord(value.threads) ? { previous: booleanOrNull(value.threads.previous) } : null,
    roles: recordsIn(value.roles).flatMap(entry => {
      const roleId = textOf(entry.roleId);
      return roleId ? [{ roleId, sendMessages: entry.sendMessages === true, threadMessages: entry.threadMessages === true }] : [];
    })
  };
}

function decodeLockedChannel(entry: Record<string, unknown>, startedAt: Date): LockedChannel[] {
  const channelId = textOf(entry.channelId);
  if (!channelId) return [];
  return [{
    channelId,
    previousSendMessages: booleanOrNull(entry.previousSendMessages),
    previousAccess: decodeLockedChannelAccess(entry.previousAccess),
    lockedAt: dateOrNull(entry.lockedAt) ?? startedAt,
    restoredAt: dateOrNull(entry.restoredAt)
  }];
}

function decodeTemporaryMute(entry: Record<string, unknown>): TemporaryMute[] {
  const userId = textOf(entry.userId);
  const expiresAt = dateOrNull(entry.expiresAt);
  return userId && expiresAt ? [{ userId, expiresAt }] : [];
}

export function decodeRaidIncident(document: StoredDocument): RaidIncidentRecord | null {
  if (!document) return null;
  const id = textOf(document._id);
  const guildId = textOf(document.guildId);
  const stage = memberOf(RAID_STAGES, document.stage);
  const startedAt = dateOrNull(document.startedAt);
  if (!id || !guildId || !stage || !startedAt) return null;
  return {
    _id: id,
    guildId,
    activeKey: textOrNull(document.activeKey) ?? undefined,
    stage,
    startedAt,
    confirmedAt: dateOrNull(document.confirmedAt),
    resolvedAt: dateOrNull(document.resolvedAt),
    lastActivityAt: dateOrNull(document.lastActivityAt) ?? startedAt,
    triggerReason: textOf(document.triggerReason),
    manual: document.manual === true,
    dryRun: document.dryRun === true,
    participants: recordsIn(document.participants).flatMap(entry => decodeParticipant(entry, startedAt)),
    lockedChannels: recordsIn(document.lockedChannels).flatMap(entry => decodeLockedChannel(entry, startedAt)),
    pendingActions: textsIn(document.pendingActions),
    errors: textsIn(document.errors),
    raidWebhookIds: textsIn(document.raidWebhookIds),
    openChannelIds: textsIn(document.openChannelIds),
    raidCreatedChannelIds: optionalTexts(document.raidCreatedChannelIds),
    raidCreatedRoleIds: optionalTexts(document.raidCreatedRoleIds),
    temporaryMutes: recordsIn(document.temporaryMutes).flatMap(decodeTemporaryMute),
    closeRequested: document.closeRequested === true,
    sanctionsStoppedAt: dateOrNull(document.sanctionsStoppedAt),
    restoreProgress: numberOrNull(document.restoreProgress) ?? 0
  };
}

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

export function decodeProtectedResource(document: StoredDocument): ProtectedResourceRecord | null {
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
