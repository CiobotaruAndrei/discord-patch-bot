"use strict";

import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import { recordServerAuditEntry } from "../../admin-records/auditLogRepository.js";
import { createThreatInspectionService } from "./threatInspectionService.js";
import { createUnreachableHostNotices, type UnreachableHostNotice } from "./unreachableHostNotices.js";
import type { SecurityRuntimeDeps, MessageEvent } from "../securityEventContext.js";
import { alertChannel, attachments, deleteThreatMessage, ownerMention } from "../securityEventContext.js";

interface MessageThreatRuntimeDeps extends SecurityRuntimeDeps {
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
    if (verdict === "confirmed") return "ridicata (amenintare confirmata)";
    if (verdict === "risky-file") return "ridicata ca tip de fisier, neconfirmata ca malware";
    if (verdict === "policy-violation") return "incalcare de politica a serverului, nu amenintare informatica";
    return "neconfirmata";
  }

  function shouldAutoDelete(
    result: { verdict: "safe" | "uncertain" | "policy-violation" | "risky-file" | "confirmed"; detectedVerdicts?: Array<"safe" | "uncertain" | "policy-violation" | "risky-file" | "confirmed"> }
  ): boolean {
    const verdicts = result.detectedVerdicts ?? [result.verdict];
    return verdicts.includes("confirmed");
  }

  async function attempt(failures: unknown[], step: () => Promise<unknown>): Promise<void> {
    try {
      await step();
    } catch (error: unknown) {
      failures.push(error);
    }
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
    const failures: unknown[] = [];
    let duplicate = false;
    await attempt(failures, async () => {
      duplicate = (await observeBotMessage(guildId, botId, message, "confirmed")).duplicate;
    });
    if (duplicate) return;
    await attempt(failures, () => recordServerAuditEntry(deps.GuildAuditLogModel, guildId, {
      userId: botId,
      action: "bot-confirmed-dangerous-activity",
      details: `botId=${botId}; verdict=confirmed; channelId=${message.channel?.id ?? ""}`
    }));
    await attempt(failures, async () => {
      const channel = await alertChannel(deps, channelId);
      await channel.send({
        content: `${owner.prefix}:rotating_light: INCIDENT CRITIC: botul <@${botId}> a postat continut confirmat periculos. Motiv: ${reason}. Rezultat: ${deletedNote}. Interventie urgenta: verifica si elimina manual botul daca e necesar.`,
        allowedMentions: owner.allowedMentions
      });
    });
    if (failures.length > 0) throw failures[0];
  }

  async function handleBotMessageCreate(message: MessageEvent, guildId: string, authorId: string, settings: GuildSettings): Promise<void> {
    const channelId = settings.threatProtectionEnabled && settings.threatAlertChannelId
      ? settings.threatAlertChannelId
      : settings.moderationGuardEnabled && settings.permissionRequestChannelId
        ? settings.permissionRequestChannelId
        : null;
    if (!channelId) return;
    const result = await threatInspector.inspectMessage(message.content ?? "", attachments(message));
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
        content: `${owner.prefix}:warning: Bot monitorizat: <@${authorId}> a postat continut clasificat ${result.verdict} (neconfirmat ca amenintare). Motiv: ${result.reason}${notice.detail}. Botul aprobat NU e eliminat automat pentru suspiciune; verificare manuala recomandata.`,
        allowedMentions: owner.allowedMentions
      });
    });
    if (observation.burstStarted) {
      const channel = await alertChannel(deps, channelId);
      await channel.send({
        content: `${owner.prefix}:warning: Activitate agregata: botul <@${authorId}> a produs ${observation.recentCount} evenimente monitorizate intr-un minut. Incidentul este grupat pentru verificare, fara eliminare automata.`,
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
    const result = await threatInspector.inspectMessage(message.content ?? "", attachments(message));
    if (result.verdict === "safe") return;
    const { verdict } = result;
    const authorId = author.id;
    let action = "mesaj pastrat; verificare manuala necesara (doar amenintarile confirmate se sterg automat)";
    if (shouldAutoDelete(result)) {
      const deletion = await deleteThreatMessage(message, deps.metrics);
      action = `${deletion} (amenintare confirmata); autorul nu a fost sanctionat automat`;
    }
    const failures: unknown[] = [];
    await attempt(failures, () => recordServerAuditEntry(deps.GuildAuditLogModel, guildId, {
      userId: authorId,
      action: verdict === "confirmed" ? "confirmed-threat-message" : "security-message-reviewed",
      details: `verdict=${verdict}; channelId=${message.channel?.id ?? ""}; result=${action}`
    }));
    const alertChannelId = settings.threatAlertChannelId;
    const notice = unreachableNotices.noticeFor(guildId, result.unreachableHosts);
    if (!notice.repeated) await attempt(failures, () => deliverNotice(notice, async () => {
      const channel = await alertChannel(deps, alertChannelId);
      await channel.send({
        content: [
          `:warning: Alerta securitate ${verdict}.`,
          `Severitate: ${threatSeverityLabel(verdict)}.`,
          `Motiv: ${result.reason}${notice.detail}.`,
          `Utilizator: <@${authorId}>.`,
          `Canal: <#${message.channel?.id ?? ""}>.`,
          `Rezultat: ${action}.`,
          `Moment: ${new Date(message.createdTimestamp ?? now()).toISOString()}.`
        ].join("\n"),
        allowedMentions: { parse: [] }
      });
    }));
    if (failures.length > 0) throw failures[0];
  }

  return { handleMessageCreate };
}
