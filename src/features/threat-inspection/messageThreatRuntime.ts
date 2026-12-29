"use strict";

import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import { collectStepFailures } from "../../shared/stepFailures.js";
import { recordServerAuditEntry } from "../admin-records/auditLogRepository.js";
import { createThreatInspectionService } from "./threatInspectionService.js";
import { createUnreachableHostNotices, type UnreachableHostNotice } from "./unreachableHostNotices.js";
import type { GuildAuditLogModelLike } from "../admin-records/auditLogRepository.js";
import type { SecurityMetricRecorder } from "../../shared/metricRecorderPorts.js";
import { alertChannel, ownerMention, type MessageEvent, type SecurityClient } from "../security-alerts/securityAlertChannel.js";
import { deleteThreatMessage, inspectedContent } from "./inspectedMessage.js";
import { tr } from "../../shared/language/botLanguage.js";

export interface MessageThreatRuntimeDeps {
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  client: SecurityClient;
  GuildAuditLogModel: GuildAuditLogModelLike;
  httpReq?: Parameters<typeof createThreatInspectionService>[0]["httpReq"];
  reputationScan?: Parameters<typeof createThreatInspectionService>[0]["reputationScan"];
  metrics?: SecurityMetricRecorder;
  now?: () => number;
  observeBotMessage(
    guildId: string,
    botId: string,
    message: MessageEvent,
    verdict: "safe" | "uncertain" | "policy-violation" | "risky-file" | "confirmed"
  ): Promise<{ duplicate: boolean; burstStarted: boolean; recentCount: number }>;
}

export function createMessageThreatRuntime(deps: MessageThreatRuntimeDeps) {
  const now = deps.now ?? Date.now;
  const threatInspector = createThreatInspectionService({ httpReq: deps.httpReq, reputationScan: deps.reputationScan });
  const observeBotMessage = deps.observeBotMessage;
  const unreachableNotices = createUnreachableHostNotices(now);

  function threatSeverityLabel(verdict: "uncertain" | "policy-violation" | "risky-file" | "confirmed"): string {
    if (verdict === "confirmed") return tr`ridicata (amenintare confirmata)`;
    if (verdict === "risky-file") return tr`ridicata ca tip de fisier, neconfirmata ca malware`;
    if (verdict === "policy-violation") return tr`incalcare de politica a serverului, nu amenintare informatica`;
    return tr`neconfirmata`;
  }

  function shouldAutoDelete(
    result: { verdict: "safe" | "uncertain" | "policy-violation" | "risky-file" | "confirmed"; detectedVerdicts?: Array<"safe" | "uncertain" | "policy-violation" | "risky-file" | "confirmed"> }
  ): boolean {
    const verdicts = result.detectedVerdicts ?? [result.verdict];
    return verdicts.includes("confirmed");
  }

  async function deliverNotice(notice: UnreachableHostNotice, send: () => Promise<void>): Promise<void> {
    try {
      await send();
    } catch (error: unknown) {
      notice.release();
      throw error;
    }
  }

  async function reportConfirmedBotThreat(
    message: MessageEvent,
    guildId: string,
    botId: string,
    channelId: string,
    reason: string
  ): Promise<void> {
    const deletedNote = await deleteThreatMessage(message, deps.metrics);
    const owner = ownerMention(message.guild?.ownerId);
    const steps = collectStepFailures();
    let duplicate = false;
    await steps.attempt(async () => {
      duplicate = (await observeBotMessage(guildId, botId, message, "confirmed")).duplicate;
    });
    if (duplicate) return;
    await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, guildId, {
      userId: botId,
      action: "bot-confirmed-dangerous-activity",
      details: `botId=${botId}; verdict=confirmed; channelId=${message.channel?.id ?? ""}`
    }));
    await steps.attempt(async () => {
      const channel = await alertChannel(deps, channelId);
      await channel.send({
        content: tr`${owner.prefix}:rotating_light: INCIDENT CRITIC: botul <@${botId}> a postat continut confirmat periculos. Motiv: ${reason}. Rezultat: ${deletedNote}. Interventie urgenta: verifica si elimina manual botul daca e necesar.`,
        allowedMentions: owner.allowedMentions
      });
    });
    steps.rethrowFirst();
  }

  async function handleBotMessageCreate(message: MessageEvent, guildId: string, authorId: string, settings: GuildSettings): Promise<void> {
    const channelId = settings.threatProtectionEnabled && settings.threatAlertChannelId
      ? settings.threatAlertChannelId
      : settings.moderationGuardEnabled && settings.permissionRequestChannelId
        ? settings.permissionRequestChannelId
        : null;
    if (!channelId) return;
    const { text, attachments } = inspectedContent(message);
    const result = await threatInspector.inspectMessage(text, attachments);
    if (shouldAutoDelete(result)) return reportConfirmedBotThreat(message, guildId, authorId, channelId, result.reason);
    const observation = await observeBotMessage(guildId, authorId, message, result.verdict);
    if (result.verdict === "safe") return;
    if (observation.duplicate) return;
    const notice = unreachableNotices.noticeFor(guildId, result.unreachableHosts);
    if (notice.repeated && !observation.burstStarted) return;
    const owner = ownerMention(message.guild?.ownerId);
    if (!notice.repeated) await deliverNotice(notice, async () => {
      const channel = await alertChannel(deps, channelId);
      await channel.send({
        content: tr`${owner.prefix}:warning: Bot monitorizat: <@${authorId}> a postat continut clasificat ${result.verdict} (neconfirmat ca amenintare). Motiv: ${result.reason}${notice.detail}. Botul aprobat NU e eliminat automat pentru suspiciune; verificare manuala recomandata.`,
        allowedMentions: owner.allowedMentions
      });
    });
    if (observation.burstStarted) {
      const channel = await alertChannel(deps, channelId);
      await channel.send({
        content: tr`${owner.prefix}:warning: Activitate agregata: botul <@${authorId}> a produs ${observation.recentCount} evenimente monitorizate intr-un minut. Incidentul este grupat pentru verificare, fara eliminare automata.`,
        allowedMentions: owner.allowedMentions
      });
    }
  }

  async function handleMessageCreate(message: MessageEvent): Promise<void> {
    const guildId = message.guild?.id;
    const author = message.author;
    if (!guildId || !author?.id) return;
    const settings = await deps.getGuildSettings(guildId);
    if (!settings) return;
    if (author.bot) return handleBotMessageCreate(message, guildId, author.id, settings);
    if (!settings.threatProtectionEnabled || !settings.threatAlertChannelId) return;
    const { text, attachments } = inspectedContent(message);
    const result = await threatInspector.inspectMessage(text, attachments);
    if (result.verdict === "safe") return;
    const { verdict } = result;
    const authorId = author.id;
    let action = tr`mesaj pastrat; verificare manuala necesara (doar amenintarile confirmate se sterg automat)`;
    if (shouldAutoDelete(result)) {
      const deletion = await deleteThreatMessage(message, deps.metrics);
      action = tr`${deletion} (amenintare confirmata); autorul nu a fost sanctionat automat`;
    }
    const steps = collectStepFailures();
    await steps.attempt(() => recordServerAuditEntry(deps.GuildAuditLogModel, guildId, {
      userId: authorId,
      action: verdict === "confirmed" ? "confirmed-threat-message" : "security-message-reviewed",
      details: `verdict=${verdict}; channelId=${message.channel?.id ?? ""}; result=${action}`
    }));
    const alertChannelId = settings.threatAlertChannelId;
    const notice = unreachableNotices.noticeFor(guildId, result.unreachableHosts);
    if (!notice.repeated) await steps.attempt(() => deliverNotice(notice, async () => {
      const channel = await alertChannel(deps, alertChannelId);
      await channel.send({
        content: [
          tr`:warning: Alerta securitate ${verdict}.`,
          tr`Severitate: ${threatSeverityLabel(verdict)}.`,
          tr`Motiv: ${result.reason}${notice.detail}.`,
          tr`Utilizator: <@${authorId}>.`,
          tr`Canal: <#${message.channel?.id ?? ""}>.`,
          tr`Rezultat: ${action}.`,
          tr`Moment: ${new Date(message.createdTimestamp ?? now()).toISOString()}.`
        ].join("\n"),
        allowedMentions: { parse: [] }
      });
    }));
    steps.rethrowFirst();
  }

  return { handleMessageCreate };
}
