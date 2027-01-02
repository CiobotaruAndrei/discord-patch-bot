"use strict";



import { createFailureLog, type FailureLog } from "../../shared/failureLog.js";
import { matchesGuildCommand, receivedSubcommand } from "../command-routing/commandMatch.js";
import { readLockedChannelPermissionState } from "../channel-lock/channelLockRecoveryRuntime.js";
import { isSecuritySetSubcommand, protectionSubcommandOf } from "../command-catalog/securitySubcommands.js";

import type { ChannelLockRecoveryRecord } from "../channel-lock/channelLockRecoveryRepository.js";
import type { LockedChannelPermissionState } from "../channel-lock/lockedChannelsRepository.js";
import { accountAgeLabel, isRecentAccount } from "../account-security/recentAccountPolicy.js";
import { deliverNewAccountAlert } from "../account-security/newAccountAlertDedup.js";

import { dateNow } from "../../shared/clock.js";
import type {
  AccountAlertClaimFn,
  OverwriteEditor,
  SecurityChannel,
  SecurityInteraction,
  SecurityLogger
} from "./securityInteractionContracts.js";
import { tr } from "../../shared/language/botLanguage.js";

export function botChannelPermissions(channel: SecurityChannel, guild: SecurityInteraction["guild"]): { has: (flag: bigint) => boolean } | null {
  const me = guild?.members?.me;
  if (!me || typeof channel.permissionsFor !== "function") return null;
  return channel.permissionsFor(me.id) ?? null;
}

export function missingChannelPermissions(perms: { has: (flag: bigint) => boolean }, required: Array<{ flag: bigint; label: string }>): string[] {
  return required.filter(entry => perms.has(entry.flag) !== true).map(entry => entry.label);
}

export function isSecurityInteraction(interaction: unknown): boolean {
  if (matchesGuildCommand(interaction, "lock-channel", "unlock-channel", "purge", "purge-amount")) return true;
  const subcommand = receivedSubcommand(interaction);
  if (matchesGuildCommand(interaction, "set")) return isSecuritySetSubcommand(subcommand);
  return matchesGuildCommand(interaction, "start", "stop") && protectionSubcommandOf(subcommand) !== null;
}

export function resultSize(result: unknown): number {
  if (Array.isArray(result)) return result.length;
  if (result && typeof result === "object" && "size" in result && typeof result.size === "number") return result.size;
  return 0;
}

export function permissionState(channel: SecurityChannel, everyoneId: string): LockedChannelPermissionState {
  return readLockedChannelPermissionState(channel, everyoneId);
}

export function stateBeforeUnfinishedLock(current: LockedChannelPermissionState, unfinished: ChannelLockRecoveryRecord | null): LockedChannelPermissionState {
  return unfinished?.command === "lock-channel" && unfinished.divergedState === current ? unfinished.desiredState : current;
}

export function permissionValue(state: LockedChannelPermissionState): boolean | null {
  return state === "allow" ? true : state === "deny" ? false : null;
}

const OVERWRITE_REVERT_ATTEMPTS = 2;

export async function revertOverwriteWithRetry(
  edit: OverwriteEditor,
  everyoneId: string,
  value: boolean | null,
  failures: FailureLog,
  attempts: number = OVERWRITE_REVERT_ATTEMPTS
): Promise<boolean> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await edit(everyoneId, { SendMessages: value });
      return true;
    } catch (error: unknown) {
      failures.note("permissionOverwrites.edit", error);
      if (attempt === attempts) return false;
    }
  }
  return false;
}

export async function sendExistingAccountAlerts(
  interaction: SecurityInteraction,
  channel: SecurityChannel,
  guildId: string,
  claim: AccountAlertClaimFn,
  logger: SecurityLogger
): Promise<{ delivered: number; sentUnconfirmed: number; undetermined: number }> {
  const members = await interaction.guild?.members?.fetch();
  const send = channel.send;
  if (!members || !send) return { delivered: 0, sentUnconfirmed: 0, undetermined: 0 };
  const now = dateNow();
  const failures = createFailureLog(logger, "NEW_ACCOUNT_ALERT");
  let delivered = 0;
  let sentUnconfirmed = 0;
  let undetermined = 0;
  for (const member of members.values()) {
    const user = member.user;
    const userId = user?.id;
    if (!user || !userId || user.bot || !isRecentAccount(user.createdTimestamp, now)) continue;
    const ticket = await claim(guildId, userId);
    if (!ticket) continue;
    const outcome = await deliverNewAccountAlert(ticket, async () => {
      await send.call(channel, {
        content: tr`:shield: Cont existent mai nou de 3 luni: <@${userId}> (${user.tag ?? userId}), creat ${accountAgeLabel(user.createdTimestamp)}.`,
        allowedMentions: { parse: [] }
      });
    }, failures);
    if (outcome === "delivered") delivered++;
    else if (outcome === "sent-unconfirmed") {
      sentUnconfirmed++;
      logger("WARN", "NEW_ACCOUNT_ALERT", "Alerta cont nou trimisa dar nefinalizata in Mongo (sent-unconfirmed); nu se retrimite, necesita reconciliere", { guildId, userId: user.id });
    } else if (outcome === "undetermined") {
      undetermined++;
      logger("ERROR", "NEW_ACCOUNT_ALERT", "Alerta cont nou trimisa, dar starea nu a putut fi persistata deloc (nedeterminata); claim-ul ramane blocat pana la reconciliere si NU se retrimite", { guildId, userId: user.id });
    }
  }
  return { delivered, sentUnconfirmed, undetermined };
}


export function channelBulkDelete(channel: SecurityChannel | null | undefined): boolean {
  return typeof channel?.bulkDelete === "function";
}

export async function backfillAccountAlerts(
  interaction: SecurityInteraction,
  channelId: string | null | undefined,
  guildId: string,
  claim: AccountAlertClaimFn,
  logger: SecurityLogger
): Promise<{ delivered: number; sentUnconfirmed: number; undetermined: number }> {
  const fetched = channelId && interaction.guild?.channels?.fetch
    ? await interaction.guild.channels.fetch(channelId)
    : null;
  return fetched
    ? sendExistingAccountAlerts(interaction, fetched, guildId, claim, logger)
    : { delivered: 0, sentUnconfirmed: 0, undetermined: 0 };
}
