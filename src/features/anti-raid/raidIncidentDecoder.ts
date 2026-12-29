import { booleanOrNull, dateOrNull, isRecord, memberOf, numberOrNull, recordsIn, textOf, textOrNull, textsIn } from "../../shared/unknownValues.js";
import { PARTICIPANT_STATES, RAID_STAGES, SANCTION_LADDER } from "./antiRaidIncidentTypes.js";
import type { LockedChannel, LockedChannelAccess, RaidIncidentRecord, RaidParticipant, SanctionStep, TemporaryMute } from "./antiRaidIncidentTypes.js";

function optionalTexts(value: unknown): string[] | undefined {
  return value === undefined || value === null ? undefined : textsIn(value);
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

export function decodeRaidIncident(document: Record<string, unknown> | null): RaidIncidentRecord | null {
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
