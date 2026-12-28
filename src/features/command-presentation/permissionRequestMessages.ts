"use strict";

import { compareRequestedApproved } from "../command-security/permissions-and-delegation/permissionRequestApproval.js";
import type { PermissionRequestRecord, PermissionRequestStatus } from "../command-security/permissions-and-delegation/permissionRequestTypes.js";
import { type DeferredText, msg, tr } from "../../shared/language/botLanguage.js";

const STATUS_LABELS: Record<PermissionRequestStatus, DeferredText> = {
  pending: msg("in asteptare"),
  approved: msg("aprobata"),
  rejected: msg("respinsa"),
  used: msg("folosita"),
  expired: msg("expirata"),
  cancelled: msg("anulata")
};

function relTime(value: Date | string | null | undefined): string {
  return value ? `<t:${Math.floor(new Date(value).getTime() / 1000)}:R>` : "-";
}

function scopeText(record: PermissionRequestRecord): string {
  const parts = [tr`tinta ${record.target || "-"}`, tr`actiune ${record.action || "-"}`];
  if (typeof record.amount === "number") parts.push(tr`cantitate ${record.amount}`);
  if (record.permissions?.length) parts.push(tr`permisiuni ${record.permissions.join("+")}`);
  if (record.botId) parts.push(tr`bot ${record.botId}`);
  return parts.join(" | ");
}

function approvedText(record: PermissionRequestRecord): string {
  const parts: string[] = [];
  if (record.approvedTarget) parts.push(tr`tinta ${record.approvedTarget}`);
  if (record.approvedAction) parts.push(tr`actiune ${record.approvedAction}`);
  if (typeof record.approvedAmount === "number") parts.push(tr`cantitate ${record.approvedAmount}`);
  if (record.approvedPermissions?.length) parts.push(tr`permisiuni ${record.approvedPermissions.join("+")}`);
  return parts.length ? tr` | aprobat: ${parts.join(", ")}` : "";
}

export function displayPermissionRequest(record: PermissionRequestRecord): string {
  const respondedBy = record.ownerId ? tr` de <@${record.ownerId}>` : "";
  return tr`#${record._id} | tip ${record.type} | solicitant <@${record.requesterId}> | ${scopeText(record)}`
    + tr`${approvedText(record)} | motiv ${record.reason || "-"} | status ${STATUS_LABELS[record.status]}`
    + tr` | cerut ${relTime(record.requestedAt)} | raspuns ${relTime(record.respondedAt)}${respondedBy}`
    + tr` | expira ${relTime(record.expiresAt)} | folosit ${relTime(record.usedAt)}`;
}

function isActivePermissionRequest(record: PermissionRequestRecord, now: number): boolean {
  return (record.status === "pending" || record.status === "approved")
    && Boolean(record.expiresAt && new Date(record.expiresAt).getTime() > now);
}

export function orderPermissionRequests(records: readonly PermissionRequestRecord[], now: number): PermissionRequestRecord[] {
  return [...records].sort((left, right) => {
    const activeDelta = (isActivePermissionRequest(right, now) ? 1 : 0) - (isActivePermissionRequest(left, now) ? 1 : 0);
    if (activeDelta !== 0) return activeDelta;
    return new Date(right.requestedAt).getTime() - new Date(left.requestedAt).getTime();
  });
}

const MESSAGE_LIMIT = 2000;

export function permissionDecisionNotice(record: PermissionRequestRecord): string {
  if (record.status === "rejected") return tr`cererea ta de securitate a fost respinsa de owner.`;
  const deadline = record.expiresAt ? tr`, pana <t:${Math.floor(new Date(record.expiresAt).getTime() / 1000)}:f>` : "";
  return tr`cererea ta de securitate a fost aprobata; ai o singura fereastra pentru operatiunea aprobata${deadline}.\n${compareRequestedApproved(record)}`;
}

export function permissionDecisionMessage(record: PermissionRequestRecord, delivered: boolean): string {
  const rejected = record.status === "rejected";
  const decision = `${rejected ? tr`Respinsa` : tr`Aprobata`}: ${displayPermissionRequest(record)}`;
  const ending = `<@${record.requesterId}> ${rejected ? tr`cererea ta a fost respinsa de owner.` : tr`cererea ta a fost aprobata.`} `
    + (delivered ? tr`Notificare directa trimisa solicitantului.` : tr`Notificarea directa nu a putut fi livrata; decizia ramane in acest canal.`);
  const complete = [decision, ...(rejected ? [] : [compareRequestedApproved(record)]), ending].join("\n");
  return complete.length <= MESSAGE_LIMIT ? complete : `${decision.slice(0, MESSAGE_LIMIT - ending.length - 1)}\n${ending}`;
}

export function stalePermissionRequestMessage(record: PermissionRequestRecord | null): string {
  const notice = tr`Cererea nu mai este activa sau a expirat.`;
  return record ? `${notice}\n${displayPermissionRequest(record)}`.slice(0, MESSAGE_LIMIT) : notice;
}

export function permissionRequestButtons(requestId: string): unknown[] {
  return [{
    type: 1,
    components: [
      { type: 2, style: 3, label: tr`Aproba`, custom_id: `permission-request:approve:${requestId}` },
      { type: 2, style: 4, label: tr`Respinge`, custom_id: `permission-request:reject:${requestId}` }
    ]
  }];
}
