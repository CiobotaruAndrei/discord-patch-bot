"use strict";

import type { LoggerFunction } from "../../shared/logging.js";
import { waitFor } from "../../shared/wait.js";
import { lookupApproval } from "../moderation-guard/approvalLookup.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import { createPermissionRequestRepository } from "../moderation-guard/permissionRequestRepository.js";
import { collectStepFailures } from "../../shared/stepFailures.js";
import { recordServerAuditEntry } from "../admin-records/auditLogRepository.js";
import { accountAgeLabel, isRecentAccount } from "./recentAccountPolicy.js";
import { assessBotRisk } from "./botRiskPolicy.js";
import { recordBotObservationEvent, startBotObservation } from "./botObservationRepository.js";
import { deliverNewAccountAlert } from "./newAccountAlertDedup.js";
import {
  ACTOR_UNKNOWN_OUTCOME,
  APPROVAL_UNREADABLE_OUTCOME,
  SANCTION_UNAVAILABLE_OUTCOME,
  describeSanctionOutcome,
  executeElevatedRoleSanction
} from "../moderation-guard/elevatedRoleSanction.js";
import type { StepFailures } from "../../shared/stepFailures.js";
import type { SanctionOutcome } from "../moderation-guard/elevatedRoleSanction.js";
import { UserFlags } from "discord.js";
import type { GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import type { SecurityMetricRecorder } from "../../shared/metricRecorderPorts.js";
import type { DelegationSanctionContext } from "../moderation-guard/elevatedRoleSanction.js";
import type { PermissionRequestModelLike } from "../moderation-guard/permissionRequestRepository.js";
import type { BotObservationModelLike } from "./botObservationRepository.js";
import type { NewAccountAlertClaim } from "./newAccountAlertDedup.js";
import type { IncomingMessage } from "../../shared/incomingMessage.js";
import { alertChannel, ownerMention, type SecurityClient } from "../security-alerts/securityAlertChannel.js";
import { botRequesterWithRetry, memberRoles, type GuildMemberEvent } from "./botAddRequester.js";
import { discordMoment } from "../../shared/discordMoment.js";
import { tr, msg, translated } from "../../shared/language/botLanguage.js";

const BOT_ADD_SANCTION_REASON =
  msg("Protectie moderation-guard: bot adaugat fara aprobare; rolurile ridicate ale solicitantului au fost retrase");

export interface BotAddSecurityRuntimeDeps {
  PermissionRequestModel?: PermissionRequestModelLike;
  isRaidConfirmed?: (guildId: string) => Promise<boolean>;
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  client: SecurityClient;
  GuildModel: BotObservationModelLike;
  GuildAuditLogModel: GuildAuditLogModelLike;
  claimNewAccountAlert?: (guildId: string, userId: string) => Promise<NewAccountAlertClaim | null>;
  sanctionContext?: (guildId: string) => Promise<DelegationSanctionContext | null>;
  logger?: LoggerFunction;
  metrics?: SecurityMetricRecorder;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

export function createBotAddSecurityRuntime(deps: BotAddSecurityRuntimeDeps) {
  const now = deps.now ?? Date.now;
  const approvals = deps.PermissionRequestModel
    ? createPermissionRequestRepository(deps.PermissionRequestModel)
    : null;
  const wait = deps.wait ?? waitFor;

  async function beginBotObservation(
    member: GuildMemberEvent,
    botId: string,
    requesterId: string | null,
    approval: "owner" | "one-time" | "unapproved-removal-failed",
    initialRisk: "normal" | "suspicious" | "dangerous",
    currentTime: number
  ): Promise<void> {
    const guildId = member.guild?.id;
    if (!guildId) return;
    await startBotObservation(deps.GuildModel, guildId, {
      botId,
      requesterId: requesterId ?? "",
      approval,
      initialRisk,
      joinedAt: new Date(member.joinedTimestamp ?? currentTime)
    });
  }

  async function sanctionRequester(guildId: string, requesterId: string | null): Promise<SanctionOutcome> {
    if (!requesterId) return ACTOR_UNKNOWN_OUTCOME;
    if (!deps.sanctionContext) return SANCTION_UNAVAILABLE_OUTCOME;

    const context = await deps.sanctionContext(guildId).catch(() => null);
    if (!context) return SANCTION_UNAVAILABLE_OUTCOME;

    const outcome = await executeElevatedRoleSanction({
      resolveActor: () => context.resolveActor(requesterId),
      botHighestRolePosition: context.botHighestRolePosition,
      everyoneRoleId: context.everyoneRoleId,
      reason: translated(BOT_ADD_SANCTION_REASON)
    });

    if (outcome.ownerInterventionRequired) {
      deps.logger?.("ERROR", "BOT_ADD", "Sanctiunea solicitantului nu s-a aplicat complet", {
        guildId,
        requesterId,
        blocked: outcome.blocked.length,
        failed: outcome.failed.length,
        verified: outcome.verified
      });
    }
    return outcome;
  }

  async function observeBotMessage(
    guildId: string,
    botId: string,
    message: IncomingMessage,
    verdict: "safe" | "uncertain" | "policy-violation" | "risky-file" | "confirmed"
  ) {
    const at = new Date(message.createdAt ?? now());
    const key = `message:${message.id ?? `${message.channelId ?? ""}:${at.getTime()}`}:${verdict}`;
    return recordBotObservationEvent(deps.GuildModel, guildId, botId, {
      key,
      kind: `message-${verdict}`,
      at,
      confirmed: verdict === "confirmed"
    });
  }

  async function handleBotAdd(member: GuildMemberEvent, settings: GuildSettings, botId: string): Promise<void> {
    const channelId = settings.permissionRequestChannelId;
    if (!settings.moderationGuardEnabled || !channelId) return;
    const steps = collectStepFailures();
    await enforceBotAdd(member, botId, steps, async payload => {
      await steps.attempt(async () => (await alertChannel(deps, channelId)).send(payload));
    });
    steps.rethrowFirst();
  }

  async function enforceBotAdd(member: GuildMemberEvent, botId: string, steps: StepFailures, notify: (payload: unknown) => Promise<void>): Promise<void> {
    if (!approvals) return;
    const guildId = String(member.guild?.id ?? "");
    if (deps.isRaidConfirmed && await deps.isRaidConfirmed(guildId).catch(() => false)) return;

    const currentTime = now();
    const requesterId = await botRequesterWithRetry(member, botId, currentTime, wait);
    const ownerId = member.guild?.ownerId;
    const addedByOwner = Boolean(requesterId) && Boolean(ownerId) && requesterId === ownerId;
    const lookup = !addedByOwner && requesterId
      ? await lookupApproval(() => approvals
        .consume(guildId, "bot-add", requesterId, { target: botId, action: "add", botId }, new Date(currentTime)))
      : null;
    const permission = lookup?.approval ?? null;
    const approved = addedByOwner || Boolean(permission);
    const owner = ownerMention(ownerId);
    const tag = member.user?.tag ?? botId;
    const risk = assessBotRisk({
      createdTimestamp: member.user?.createdTimestamp,
      verifiedBot: member.user?.flags?.has(UserFlags.VerifiedBot) === true,
      approved,
      roles: memberRoles(member),
      guildRoleCount: member.guild?.roles?.cache?.size ?? 0
    }, currentTime);
    if (addedByOwner) {
      await notify({
        content: tr`${owner.prefix}:white_check_mark: Bot adaugat direct de ownerul serverului. Bot: ${tag} (${botId}). Ownerul nu are nevoie de aprobare one-time.`,
        allowedMentions: owner.allowedMentions
      });
      await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, String(member.guild?.id), {
        userId: requesterId ?? "",
        action: "bot-add-owner-direct",
        details: `botId=${botId}; ownerId=${requesterId ?? "unknown"}; result=allowed`
      }));
    } else if (!permission) {
      const kick = member.kick;
      let removed = typeof kick === "function";
      if (typeof kick === "function") {
        try {
          await kick.call(member, tr`Bot adaugat fara aprobare owner valida si neconsumata`);
        } catch {
          removed = false;
        }
      }
      const sanction = lookup?.readable === false
        ? APPROVAL_UNREADABLE_OUTCOME
        : await sanctionRequester(guildId, requesterId);
      const sanctionLine = describeSanctionOutcome(sanction);
      const sanctionDetail = `sanctiune=${sanction.attempted ? "aplicata" : "neincercata"}; retrase=${sanction.removed.length}; blocate=${sanction.blocked.length}; ramase=${sanction.failed.length}; verificata=${sanction.verified}`;

      if (!removed) {
        await notify({
          content: tr`${owner.prefix}:rotating_light: INCIDENT CRITIC: botul neaprobat ${tag} (${botId}) NU a putut fi eliminat (rolul botului de securitate e sub rolul botului adaugat sau lipseste Kick Members). Muta botul de securitate mai sus in ierarhie sau elimina manual botul. Solicitant audit: ${requesterId ? `<@${requesterId}>` : tr`nedetectat dupa reincercari`}.\n${sanctionLine}`,
          allowedMentions: owner.allowedMentions
        });
        await steps.attempt(() => beginBotObservation(member, botId, requesterId, "unapproved-removal-failed", risk.level, currentTime));
        await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, String(member.guild?.id), {
          userId: requesterId ?? "",
          action: "bot-add-removal-failed",
          details: `botId=${botId}; requesterId=${requesterId ?? "unknown"}; result=removal-failed-hierarchy; ${sanctionDetail}`
        }));
        return;
      }
      deps.metrics?.botAddBlocked();
      await notify({
        content: tr`${owner.prefix}:shield: Bot neaprobat eliminat. Bot: ${tag} (${botId}). Solicitant audit: ${requesterId ? `<@${requesterId}>` : tr`nedetectat dupa reincercari`}.\n${sanctionLine}`,
        allowedMentions: owner.allowedMentions
      });
      await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, String(member.guild?.id), {
        userId: requesterId ?? "",
        action: "bot-add-blocked",
        details: `botId=${botId}; requesterId=${requesterId ?? "unknown"}; result=kicked; ${sanctionDetail}`
      }));
    } else {
      await notify({
        content: tr`${owner.prefix}:white_check_mark: Bot aprobat adaugat. Bot: ${tag} (${botId}). Solicitant audit: <@${requesterId}>. Aprobarea one-time a fost consumata.`,
        allowedMentions: owner.allowedMentions
      });
      await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, String(member.guild?.id), {
        userId: requesterId ?? "",
        action: "bot-add-approved-used",
        details: `botId=${botId}; requesterId=${requesterId}; requestId=${permission._id}`
      }));
    }
    if (approved) {
      await steps.attempt(() => beginBotObservation(member, botId, requesterId, addedByOwner ? "owner" : "one-time", risk.level, currentTime));
    }
    const approvalLabel = addedByOwner ? tr`owner direct` : permission ? tr`valida si consumata` : tr`absenta`;
    if (risk.level === "suspicious" || risk.level === "dangerous") {
      const classification = risk.level === "dangerous"
        ? tr`${owner.prefix}:rotating_light: Bot cu risc ridicat detectat (scor ${risk.score}). Bot: ${tag} (${botId}). Semnale: ${risk.signals.join("; ")}.`
        : tr`${owner.prefix}:warning: Bot suspect detectat (scor ${risk.score}). Bot: ${tag} (${botId}). Semnale: ${risk.signals.join("; ")}. Cont creat: ${accountAgeLabel(member.user?.createdTimestamp)}.`;
      await notify({ content: classification, allowedMentions: owner.allowedMentions });
      const action = risk.level === "dangerous"
        ? tr`${owner.prefix}:shield: Actiune recomandata pentru bot cu risc ridicat: ${approved ? tr`monitorizare owner necesara — verifica permisiunile si activitatea botului.` : tr`botul a fost eliminat automat; verifica cine a incercat sa il adauge.`} Aprobare: ${approvalLabel}.`
        : tr`${owner.prefix}:shield: Actiune recomandata pentru bot suspect: verifica manual permisiunile, rolurile si comportamentul botului si retrage accesul daca nu il recunosti. Aprobare: ${approvalLabel}.`;
      await notify({ content: action, allowedMentions: owner.allowedMentions });
    }
  }

  async function handleGuildMemberAdd(member: GuildMemberEvent): Promise<void> {
    const guildId = member.guild?.id;
    const user = member.user;
    if (!guildId || !user?.id) return;
    const settings = await deps.getGuildSettings(guildId);
    if (!settings) return;
    if (user.bot) return handleBotAdd(member, settings, user.id);
    if (!settings.newAccountAlertsEnabled || !settings.newAccountAlertChannelId || !isRecentAccount(user.createdTimestamp, new Date(now()))) return;
    const claim = deps.claimNewAccountAlert ? await deps.claimNewAccountAlert(guildId, user.id) : null;
    if (deps.claimNewAccountAlert && !claim) return;
    const channel = await alertChannel(deps, settings.newAccountAlertChannelId);
    const createdText = typeof user.createdTimestamp === "number" ? discordMoment(new Date(user.createdTimestamp)) : tr`necunoscuta`;
    const joinedText = typeof member.joinedTimestamp === "number" ? discordMoment(new Date(member.joinedTimestamp)) : tr`necunoscuta`;
    const outcome = await deliverNewAccountAlert(claim, async () => {
      await channel.send({
        content: [
          tr`:shield: Cont nou detectat: <@${user.id}> (${user.tag ?? user.id}).`,
          tr`ID utilizator: ${user.id}.`,
          tr`Cont creat: ${createdText} (${accountAgeLabel(user.createdTimestamp)}).`,
          tr`Intrat pe server: ${joinedText}.`
        ].join("\n"),
        allowedMentions: { parse: [] }
      });
    });
    if (outcome === "undetermined") {
      deps.logger?.("ERROR", "NEW_ACCOUNT_ALERT", "Alerta cont nou trimisa, dar starea nu a putut fi persistata deloc (nedeterminata); claim-ul ramane blocat pana la reconciliere si NU se retrimite", { guildId, userId: user.id });
    }
  }

  return { handleGuildMemberAdd, observeBotMessage };
}
