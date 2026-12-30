"use strict";

import type { BotAuditLogEntry, ServerAuditLogEntry } from "./adminRecordsTypes.js";
import { escapeInlineText, formatUserReference } from "../../shared/discordText.js";
import { auditDetailText, auditResultText } from "./auditLogDetailText.js";
import { tr } from "../../shared/language/botLanguage.js";
import { discordTime } from "../../shared/discordMoment.js";
function formatAuditDate(value: Date | string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return tr`data necunoscuta`;
  return discordTime(date, "R");
}

export function botLogLines(entries: BotAuditLogEntry[]): string[] {
  if (!entries.length) return [tr`Nu exista actiuni admin salvate pentru acest server.`];
  const lines = entries.map(entry => [
    `- ${formatAuditDate(entry.at)} ${formatUserReference(entry.userId || "")}`,
    tr`comanda: \`${entry.command}\``,
    tr`rezultat: ${escapeInlineText(auditResultText(entry.result), 200)}`,
    entry.details ? tr`detalii: ${escapeInlineText(auditDetailText(entry.details), 400)}` : ""
  ].filter(Boolean).join(" | "));
  return [`Bot log (${entries.length}):`, ...lines];
}

export function serverLogLines(entries: ServerAuditLogEntry[]): string[] {
  if (!entries.length) return [tr`Nu exista schimbari importante salvate pentru acest server.`];
  const lines = entries.map(entry => [
    `- ${formatAuditDate(entry.at)} actor: ${formatUserReference(entry.actorId || entry.userId || "")}`,
    entry.targetId ? tr`tinta: ${formatUserReference(entry.targetId)}` : "",
    tr`actiune: \`${entry.action}\``,
    entry.details ? tr`detalii: ${escapeInlineText(auditDetailText(entry.details), 400)}` : ""
  ].filter(Boolean).join(" | "));
  return [`Server log (${entries.length}):`, ...lines];
}
