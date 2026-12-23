"use strict";

import type { BotAuditLogEntry, ServerAuditLogEntry } from "./adminRecordsTypes.js";
import { escapeInlineText, formatUserReference } from "../../shared/discordText.js";

export { formatUserReference };

export function formatAuditDate(value: Date | string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "data necunoscuta";
  return `<t:${Math.floor(date.getTime() / 1000)}:R>`;
}

export function botLogLines(entries: BotAuditLogEntry[]): string[] {
  if (!entries.length) return ["Nu exista actiuni admin salvate pentru acest server."];
  const lines = entries.map(entry => [
    `- ${formatAuditDate(entry.at)} ${formatUserReference(entry.userId || "")}`,
    `comanda: \`${entry.command}\``,
    `rezultat: ${escapeInlineText(entry.result, 200)}`,
    entry.details ? `detalii: ${escapeInlineText(entry.details, 400)}` : ""
  ].filter(Boolean).join(" | "));
  return [`Bot log (${entries.length}):`, ...lines];
}

export function serverLogLines(entries: ServerAuditLogEntry[]): string[] {
  if (!entries.length) return ["Nu exista schimbari importante salvate pentru acest server."];
  const lines = entries.map(entry => [
    `- ${formatAuditDate(entry.at)} actor: ${formatUserReference(entry.actorId || entry.userId || "")}`,
    entry.targetId ? `tinta: ${formatUserReference(entry.targetId)}` : "",
    `actiune: \`${entry.action}\``,
    entry.details ? `detalii: ${escapeInlineText(entry.details, 400)}` : ""
  ].filter(Boolean).join(" | "));
  return [`Server log (${entries.length}):`, ...lines];
}
