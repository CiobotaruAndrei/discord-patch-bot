"use strict";

import { discordMoment, discordTime } from "../../../shared/discordMoment.js";
import { AD_REQUEST_BUTTONS } from "../../command-routing/buttonIds.js";
import { APPROVAL_STATUS_LABELS } from "../../moderation-guard/approvalStatusLabels.js";
import { AD_STRIKE_LIMIT } from "../adRequestTypes.js";

import { escapeInlineText, quoteUntrusted } from "../../../shared/discordText.js";
import type { AdAttemptRecord, AdRequestRecord, AdRequestStatus } from "../adRequestTypes.js";
import { type DeferredText, msg, tr } from "../../../shared/language/botLanguage.js";

const STATUS_ORDER: Record<AdRequestStatus, number> = {
  pending: 0, approved: 1, rejected: 2, used: 3, expired: 4, cancelled: 5
};

function summary(text: string): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  return trimmed.length > 120 ? `${trimmed.slice(0, 117)}...` : trimmed || tr`(fara text)`;
}

export function displayAdRequest(record: AdRequestRecord): string {
  const parts = [
    `\`${record._id}\` — <@${record.requesterId}> — **${APPROVAL_STATUS_LABELS[record.status]}**`,
    tr`Reclama: ${summary(record.adText)}`
  ];
  if (record.invite) parts.push(tr`Invitatie: ${record.invite}`);
  if (record.link) parts.push(tr`Link: ${record.link}`);
  if (record.attachmentUrl) parts.push(tr`Atasament: da`);
  if (record.target) parts.push(tr`Tinta promovata: ${record.target.replace(/^invitatie:/, "discord.gg/")}`);
  parts.push(tr`Ceruta: ${discordMoment(record.requestedAt)}; decisa: ${discordMoment(record.respondedAt)}${record.ownerId ? tr` de <@${record.ownerId}>` : ""}`);
  parts.push(tr`Expira: ${discordMoment(record.expiresAt)}; folosita: ${discordMoment(record.usedAt)}`);
  return parts.join("\n");
}

export function orderAdRequests(records: readonly AdRequestRecord[]): AdRequestRecord[] {
  return [...records].sort((left, right) => {
    const byStatus = STATUS_ORDER[left.status] - STATUS_ORDER[right.status];
    if (byStatus !== 0) return byStatus;
    return new Date(right.requestedAt).getTime() - new Date(left.requestedAt).getTime();
  });
}

export function adRequestLines(records: readonly AdRequestRecord[]): string[] {
  if (records.length === 0) return [];
  const active = records.filter(record => record.status === "pending" || record.status === "approved").length;
  return [
    tr`Cereri de reclama: ${records.length} (active: ${active})`,
    ...orderAdRequests(records).map(displayAdRequest)
  ];
}

export function adAttemptLines(userId: string, record: AdAttemptRecord | null): string[] {
  if (!record) {
    return [tr`<@${userId}> nu are nicio tentativa de reclama neautorizata. Contor: 0/${AD_STRIKE_LIMIT}.`];
  }
  const lines = [
    tr`<@${userId}> — contor activ: **${record.strikes}/${AD_STRIKE_LIMIT}**`,
    tr`Reclame sterse in total: ${record.totalDeleted}; warn-uri automate: ${record.totalWarns}`,
    tr`Ultima tentativa: ${discordMoment(record.lastAttemptAt)}${record.lastChannelId ? tr` in <#${record.lastChannelId}>` : ""}`
  ];
  if (record.history.length > 0) {
    lines.push(tr`Istoric (cele mai recente ultimele):`);
    for (const entry of record.history.slice(-15)) {
      lines.push(`  - ${discordMoment(entry.at)}${entry.channelId ? ` <#${entry.channelId}>` : ""}: ${entry.summary}${entry.warned ? tr` (warn emis)` : ""}`);
    }
  }
  return lines;
}

const CLOSED_REQUEST_LABELS: Record<AdRequestStatus, DeferredText> = {
  pending: msg("nu mai poate fi decisa"),
  approved: msg("a fost deja aprobata"),
  rejected: msg("a fost deja respinsa"),
  used: msg("a fost aprobata si folosita"),
  expired: msg("a expirat"),
  cancelled: msg("a fost anulata")
};

function until(value: Date | null): string {
  return value ? tr` pana ${discordTime(value, "t")}` : "";
}

export function adDecisionMessage(record: AdRequestRecord, ownerId: string, notified: boolean): string {
  return [
    record.status === "rejected"
      ? tr`Respinsa de <@${ownerId}>. Solicitant: <@${record.requesterId}>.`
      : tr`Aprobata de <@${ownerId}> pentru <@${record.requesterId}>. Aprobarea e valabila doar pentru aceasta reclama si acest utilizator, o singura data${until(record.expiresAt)}.`,
    quoteUntrusted(record.adText),
    notified
      ? tr`Solicitantul a fost anuntat in privat.`
      : tr`Solicitantul nu a putut fi anuntat in privat; spune-i tu decizia.`
  ].join("\n");
}

export function adDecisionNotice(record: AdRequestRecord, guildName: string | undefined): string {
  const place = guildName ? tr` pe serverul ${escapeInlineText(guildName, 200)}` : "";
  return [
    record.status === "rejected"
      ? tr`Cererea ta de reclama${place} a fost respinsa de proprietar.`
      : tr`Cererea ta de reclama${place} a fost aprobata. O poti publica o singura data, exact cum ai trimis-o${until(record.expiresAt)}.`,
    quoteUntrusted(record.adText)
  ].join("\n");
}

export function staleAdRequestMessage(record: AdRequestRecord | null): string {
  const reason = record ? CLOSED_REQUEST_LABELS[record.status] : tr`nu mai exista`;
  const notice = tr`Cererea nu mai este in asteptare: ${reason}.`;
  return record ? tr`${notice} Solicitant: <@${record.requesterId}>.\n${quoteUntrusted(record.adText)}` : notice;
}

export function adRequestButtons(requestId: string): Array<Record<string, unknown>> {
  return [{
    type: 1,
    components: [
      { type: 2, style: 3, label: tr`Aproba`, custom_id: AD_REQUEST_BUTTONS.id("approve", requestId) },
      { type: 2, style: 4, label: tr`Respinge`, custom_id: AD_REQUEST_BUTTONS.id("reject", requestId) }
    ]
  }];
}
