"use strict";

import { requiredId } from "../../shared/knownIds.js";
import { attributeReason } from "./moderationAttribution.js";

import type { ModerationRecord } from "./moderationRecords.js";
import type { RecordSanctionIntent, SanctionIntent } from "./sanctionIntent.js";
import type { AnnouncedSanction, MemberNotice } from "./sanctionNotice.js";
import { tr } from "../../shared/language/botLanguage.js";
import { announceWarningOrBan, type WarnLimitBanOutcome } from "./warnLimitBan.js";

export type ModerationBotPermission = "ModerateMembers" | "KickMembers" | "BanMembers";

export type ModerationCommand =
  | "timeout"
  | "mute"
  | "remove-timeout"
  | "unmute"
  | "kick"
  | "ban"
  | "unban"
  | "warn"
  | "remove-warn"
  | "warn-ban-limit";

type SanctionField = "moderationTimeouts" | "moderationMutes";

type TimeoutRestoreState = "restored" | "expired" | "failed";

export type ModerationOutcome =
  | { kind: "invalid-reason"; message: string }
  | { kind: "invalid-limit" }
  | { kind: "limit-changed"; previous: number; limit: number }
  | { kind: "user-required" }
  | { kind: "unban-unavailable" }
  | { kind: "unbanned" }
  | { kind: "not-banned" }
  | { kind: "target-unavailable" }
  | { kind: "invalid-duration"; maxDays: number }
  | { kind: "bot-missing-permission"; permission: ModerationBotPermission }
  | { kind: "discord-action-unavailable"; action: "timeout" | "remove-timeout" | "kick" | "ban" }
  | { kind: "sanctioned"; command: "timeout" | "mute"; expiresAt: Date; memberNotice: MemberNotice }
  | { kind: "conflicting-sanctions" }
  | { kind: "wrong-sanction-type"; has: "timeout" | "mute"; asked: "timeout" | "mute" }
  | { kind: "no-active-sanction"; asked: "timeout" | "mute" }
  | { kind: "sanction-removed" }
  | { kind: "sanction-remove-partial"; asked: "timeout" | "mute"; restoreState: TimeoutRestoreState }
  | { kind: "member-removed"; command: "kick" | "ban"; expiresAt: Date | null; memberNotice: MemberNotice }
  | { kind: "warn-removed"; remaining: number }
  | { kind: "no-warnings" }
  | { kind: "warn-needs-evidence" }
  | { kind: "warn-channel-required" }
  | { kind: "warn-channel-missing-permissions"; missing: readonly string[] }
  | { kind: "warn-channel-without-id" }
  | { kind: "warn-channel-unavailable" }
  | { kind: "warn-orphaned" }
  | { kind: "warned"; count: number; autoBan: WarnLimitBanOutcome; memberNotice: MemberNotice }
  | { kind: "unknown-command" };

export type ModerationInput = {
  command: ModerationCommand;
  rawReason: string | undefined;
  hasAttachment: boolean;
  duration: number | null;
  durationGiven: boolean;
  limit: number | null;
  userId: string | null;
  username: string | undefined;
  moderatorId: string;
};

export type ModerationTarget = {
  canAct: boolean;
  canTimeout: boolean;
  canKick: boolean;
  canBan: boolean;
  isTimedOut?: boolean;
  timeout: (durationMs: number | null, reason?: string) => Promise<unknown>;
  kick: (reason?: string) => Promise<unknown>;
  ban: (reason: string | undefined) => Promise<unknown>;
};

export type WarningChannel =
  | { status: "ready"; send: (reason: string | null, count: number) => Promise<unknown> }
  | { status: "not-selected" }
  | { status: "missing-permissions"; missing: readonly string[] }
  | { status: "without-id" }
  | { status: "unavailable" };

export type ModerationDeps = {
  validateReason: (raw: string | undefined) => string | null;
  discordReason: (reason: string | null) => string | undefined;
  botHasPermission: (permission: ModerationBotPermission) => boolean;
  resolveTarget: () => Promise<ModerationTarget | null>;
  unbanUser: ((reason: string | undefined) => Promise<boolean>) | null;
  banAbsentUser: ((reason: string | undefined) => Promise<unknown>) | null;
  setWarnBanLimit: (limit: number) => Promise<number>;
  saveSanction: (command: "timeout" | "mute", record: ModerationRecord) => Promise<void>;
  findSanctionsForUser: () => Promise<{ timeout: ModerationRecord | null; mute: ModerationRecord | null }>;
  removeSanction: (field: SanctionField) => Promise<unknown>;
  removeWarning: () => Promise<{ removed: boolean; remaining: number }>;
  resolveWarningChannel: () => Promise<WarningChannel>;
  addWarning: (warningId: string) => Promise<{ count: number; limit: number }>;
  dropWarning: (warningId: string) => Promise<boolean>;
  newWarningId: () => string;
  reportOrphanedWarning: (error: unknown) => void;
  reportFailedAutoBan: (error: unknown) => void;
  now: () => number;
  recorded: RecordSanctionIntent;
  removeAnnounced: (sanction: AnnouncedSanction, act: () => Promise<unknown>) => Promise<MemberNotice>;
  announceApplied: (sanction: AnnouncedSanction) => Promise<MemberNotice>;
  forgetPlannedUnbans: () => Promise<void>;
};

export const MAX_TIMEOUT_DAYS = 28;
export const MAX_BAN_DAYS = 365;

const SANCTION_FIELD: Record<"timeout" | "mute", SanctionField> = {
  timeout: "moderationTimeouts",
  mute: "moderationMutes"
};

function pairedSanction(command: "remove-timeout" | "unmute"): { asked: "timeout" | "mute"; opposite: "timeout" | "mute" } {
  return command === "remove-timeout" ? { asked: "timeout", opposite: "mute" } : { asked: "mute", opposite: "timeout" };
}

async function restoreTimeout(target: ModerationTarget, record: ModerationRecord | null, now: number): Promise<"restored" | "expired"> {
  if (!record?.expiresAt) return "expired";
  const remaining = new Date(record.expiresAt).getTime() - now;
  if (remaining <= 0) return "expired";
  await target.timeout(remaining, record.reason);
  return "restored";
}

function silenceBefore({ timeout, mute }: { timeout: ModerationRecord | null; mute: ModerationRecord | null }): SanctionIntent["previous"] {
  if (timeout) return { kind: "timeout", record: timeout };
  return mute ? { kind: "mute", record: mute } : null;
}

async function undoUnsavedTimeout(
  deps: ModerationDeps,
  target: ModerationTarget,
  command: "timeout" | "mute",
  previous: { timeout: ModerationRecord | null; mute: ModerationRecord | null }
): Promise<void> {
  const active = previous.timeout ?? previous.mute;
  const restored = await restoreTimeout(target, active, deps.now()).catch(() => "expired");
  if (restored === "expired") await target.timeout(null);
  if (active && restored === "restored") await deps.saveSanction(previous.timeout ? "timeout" : "mute", active);
  else await deps.removeSanction(SANCTION_FIELD[command]);
}

async function applySanction(
  command: "timeout" | "mute",
  input: ModerationInput,
  deps: ModerationDeps,
  target: ModerationTarget,
  discordReason: string | undefined
): Promise<ModerationOutcome> {
  if (!input.duration) return { kind: "invalid-duration", maxDays: MAX_TIMEOUT_DAYS };
  if (!deps.botHasPermission("ModerateMembers")) return { kind: "bot-missing-permission", permission: "ModerateMembers" };
  if (!target.canTimeout) return { kind: "discord-action-unavailable", action: "timeout" };

  const expiresAt = new Date(deps.now() + input.duration);
  const record: ModerationRecord = {
    userId: requiredId(input.userId, "input.userId"),
    username: input.username || requiredId(input.userId, "input.userId"),
    moderatorId: input.moderatorId,
    appliedAt: new Date(deps.now()),
    expiresAt,
    ...(discordReason === undefined ? {} : { reason: discordReason })
  };

  const duration = input.duration;
  const previous = await deps.findSanctionsForUser();
  const sanction = { sanction: command, reason: discordReason, appliedAt: record.appliedAt, expiresAt };
  const memberNotice = await deps.recorded({ ...sanction, previous: silenceBefore(previous) }, async () => {
    await target.timeout(duration, attributeReason(discordReason, input.moderatorId));
    try {
      await deps.saveSanction(command, record);
    } catch (error: unknown) {
      await undoUnsavedTimeout(deps, target, command, previous).catch(() => undefined);
      throw error;
    }
    return deps.announceApplied(sanction);
  });
  return { kind: "sanctioned", command, expiresAt, memberNotice };
}

async function liftSanction(
  command: "remove-timeout" | "unmute",
  moderatorId: string,
  deps: ModerationDeps,
  target: ModerationTarget
): Promise<ModerationOutcome> {
  if (!deps.botHasPermission("ModerateMembers")) return { kind: "bot-missing-permission", permission: "ModerateMembers" };

  const { asked, opposite } = pairedSanction(command);
  const records = await deps.findSanctionsForUser();
  if (records.timeout && records.mute) return { kind: "conflicting-sanctions" };

  const active = asked === "timeout" ? records.timeout : records.mute;
  const other = asked === "timeout" ? records.mute : records.timeout;
  if (!active && other) return { kind: "wrong-sanction-type", has: opposite, asked };
  const unrecordedTimeout = !active && asked === "timeout" && target.isTimedOut === true;
  if (!active && !unrecordedTimeout) return { kind: "no-active-sanction", asked };
  if (!target.canTimeout) return { kind: "discord-action-unavailable", action: "remove-timeout" };

  const reason = attributeReason(undefined, moderatorId);
  if (!active) {
    await target.timeout(null, reason);
    return { kind: "sanction-removed" };
  }
  const undone: { restoreState: TimeoutRestoreState | null } = { restoreState: null };
  const lift = { sanction: asked, reason: undefined, appliedAt: new Date(deps.now()), previous: { kind: asked, record: active } };
  try {
    await deps.recorded(lift, async () => {
      await target.timeout(null, reason);
      try {
        await deps.removeSanction(SANCTION_FIELD[asked]);
      } catch (error: unknown) {
        undone.restoreState = await restoreTimeout(target, active, deps.now()).catch(() => "failed" as const);
        throw error;
      }
    });
  } catch (error: unknown) {
    if (!undone.restoreState) throw error;
    return { kind: "sanction-remove-partial", asked, restoreState: undone.restoreState };
  }
  return { kind: "sanction-removed" };
}

function removalSanction(command: "kick" | "ban", input: ModerationInput, deps: ModerationDeps, reason: string | undefined): AnnouncedSanction {
  const now = deps.now();
  return {
    sanction: command,
    reason,
    appliedAt: new Date(now),
    expiresAt: command === "ban" && input.duration ? new Date(now + input.duration) : null
  };
}

async function removeMember(
  command: "kick" | "ban",
  input: ModerationInput,
  deps: ModerationDeps,
  target: ModerationTarget,
  discordReason: string | undefined
): Promise<ModerationOutcome> {
  const permission = command === "kick" ? "KickMembers" : "BanMembers";
  if (!deps.botHasPermission(permission)) return { kind: "bot-missing-permission", permission };
  if (command === "kick") {
    if (!target.canKick) return { kind: "discord-action-unavailable", action: "kick" };
  } else if (!target.canBan) {
    return { kind: "discord-action-unavailable", action: "ban" };
  }
  const attributed = attributeReason(discordReason, input.moderatorId);
  const sanction = removalSanction(command, input, deps, discordReason);
  const memberNotice = await deps.recorded(sanction, () => deps.removeAnnounced(sanction, () => command === "kick" ? target.kick(attributed) : target.ban(attributed)));
  return { kind: "member-removed", command, expiresAt: sanction.expiresAt, memberNotice };
}

async function banAbsentUser(input: ModerationInput, deps: ModerationDeps, discordReason: string | undefined): Promise<ModerationOutcome> {
  if (!deps.botHasPermission("BanMembers")) return { kind: "bot-missing-permission", permission: "BanMembers" };
  const ban = deps.banAbsentUser;
  if (!ban) return { kind: "discord-action-unavailable", action: "ban" };
  const sanction = removalSanction("ban", input, deps, discordReason);
  const memberNotice = await deps.recorded(sanction, () => deps.removeAnnounced(sanction, () => ban(attributeReason(discordReason, input.moderatorId))));
  return { kind: "member-removed", command: "ban", expiresAt: sanction.expiresAt, memberNotice };
}

async function dropLatestWarning(deps: ModerationDeps): Promise<ModerationOutcome> {
  const result = await deps.removeWarning();
  return result.removed ? { kind: "warn-removed", remaining: result.remaining } : { kind: "no-warnings" };
}

async function recordWarning(
  input: ModerationInput,
  deps: ModerationDeps,
  target: ModerationTarget,
  reason: string | null,
  discordReason: string | undefined
): Promise<ModerationOutcome> {
  if (!reason && !input.hasAttachment) return { kind: "warn-needs-evidence" };

  const channel = await deps.resolveWarningChannel();
  if (channel.status === "not-selected") return { kind: "warn-channel-required" };
  if (channel.status === "missing-permissions") return { kind: "warn-channel-missing-permissions", missing: channel.missing };
  if (channel.status === "without-id") return { kind: "warn-channel-without-id" };
  if (channel.status === "unavailable") return { kind: "warn-channel-unavailable" };

  const warning = { warningId: deps.newWarningId(), reason: discordReason, appliedAt: new Date(deps.now()) };
  return deps.recorded({ sanction: "warn", ...warning }, () => saveAnnouncedWarning(deps, target, channel, reason, warning));
}

async function saveAnnouncedWarning(
  deps: ModerationDeps,
  target: ModerationTarget,
  channel: Extract<WarningChannel, { status: "ready" }>,
  reason: string | null,
  warning: { warningId: string; reason: string | undefined; appliedAt: Date }
): Promise<ModerationOutcome> {
  const { warningId } = warning;
  const result = await deps.addWarning(warningId);
  try {
    await channel.send(reason, result.count);
  } catch (error: unknown) {
    const rolledBack = await deps.dropWarning(warningId).then(() => true).catch(() => false);
    if (!rolledBack) {
      deps.reportOrphanedWarning(error);
      return { kind: "warn-orphaned" };
    }
    throw error;
  }

  const outcome = await announceWarningOrBan(
    { ...result, ...warning },
    { ...deps, canBan: () => target.canBan && deps.botHasPermission("BanMembers"), ban: target.ban }
  );
  return { kind: "warned", count: result.count, ...outcome };
}

export async function applyModerationCommand(input: ModerationInput, deps: ModerationDeps): Promise<ModerationOutcome> {
  let reason: string | null;
  try {
    reason = deps.validateReason(input.rawReason);
  } catch (error: unknown) {
    return { kind: "invalid-reason", message: error instanceof Error ? error.message : tr`Motivul nu este valid.` };
  }
  const discordReason = deps.discordReason(reason);

  if (input.command === "warn-ban-limit") {
    if (!input.limit || input.limit < 1) return { kind: "invalid-limit" };
    const previous = await deps.setWarnBanLimit(input.limit);
    return { kind: "limit-changed", previous, limit: input.limit };
  }

  if (!input.userId) return { kind: "user-required" };

  if (input.command === "unban") {
    if (!deps.botHasPermission("BanMembers") || !deps.unbanUser) return { kind: "unban-unavailable" };
    const unbanned = await deps.unbanUser(attributeReason(discordReason, input.moderatorId));
    await deps.forgetPlannedUnbans();
    return { kind: unbanned ? "unbanned" : "not-banned" };
  }

  if (input.command === "ban" && input.durationGiven && !input.duration) return { kind: "invalid-duration", maxDays: MAX_BAN_DAYS };

  const target = await deps.resolveTarget();
  if (!target && input.command === "ban") return banAbsentUser(input, deps, discordReason);
  if (!target && input.command === "remove-warn") return dropLatestWarning(deps);
  if (!target?.canAct) return { kind: "target-unavailable" };

  switch (input.command) {
    case "timeout":
    case "mute":
      return applySanction(input.command, input, deps, target, discordReason);
    case "remove-timeout":
    case "unmute":
      return liftSanction(input.command, input.moderatorId, deps, target);
    case "kick":
    case "ban":
      return removeMember(input.command, input, deps, target, discordReason);
    case "remove-warn":
      return dropLatestWarning(deps);
    case "warn":
      return recordWarning(input, deps, target, reason, discordReason);
    default:
      return { kind: "unknown-command" };
  }
}
