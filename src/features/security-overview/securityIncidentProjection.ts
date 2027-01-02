"use strict";

import { securityIncident } from "./securityIncidentContract.js";

import type { SecurityIncident, SecuritySeverity } from "./securityIncidentContract.js";
import type { ServerAuditLogEntry } from "../admin-records/adminRecordsTypes.js";
import type { RaidIncidentRecord } from "../anti-raid/antiRaidIncidentTypes.js";
import type { PermissionRequestRecord } from "../moderation-guard/permissionRequestTypes.js";
import type { AdRequestRecord, AdAttemptRecord } from "../ad-protection/adRequestTypes.js";
import { APPROVAL_STATUS_LABELS } from "../moderation-guard/approvalStatusLabels.js";
import { RAID_STAGE_LABELS } from "../anti-raid/raidStateLabels.js";
import { auditDetailText } from "../admin-records/auditLogDetailText.js";
import { tr } from "../../shared/language/botLanguage.js";
import { textFrom } from "../../shared/plainValues.js";

const CRITICAL_AUDIT_MARKERS = ["owner-intervention", "reverted", "sanctioned", "raid"];

function auditSeverity(action: string): SecuritySeverity {
  if (action.includes("owner-intervention")) return "critical";
  return CRITICAL_AUDIT_MARKERS.some(marker => action.includes(marker)) ? "warning" : "info";
}

function dateOf(value: unknown): Date {
  if (value instanceof Date) return value;
  const parsed = new Date(textFrom(value));
  return Number.isFinite(parsed.getTime()) ? parsed : new Date(0);
}

export function projectAuditEntry(record: ServerAuditLogEntry): SecurityIncident {
  return securityIncident({
    incidentId: `audit:${record.serverId}:${record.action}:${dateOf(record.at).getTime()}:${record.userId || "necunoscut"}`,
    module: "audit",
    source: "audit",
    at: dateOf(record.at),
    actorId: record.userId || null,
    target: record.targetId ?? null,
    actions: [record.action],
    result: tr`inregistrat in auditul serverului`,
    severity: auditSeverity(record.action),
    evidence: auditDetailText(record.details ?? "")
  });
}

export function projectRaidIncident(record: RaidIncidentRecord): SecurityIncident {
  const sanctioned = record.participants.filter(entry => entry.state === "stopped").length;
  return securityIncident({
    incidentId: record._id,
    module: "anti-raid",
    source: "raid",
    at: dateOf(record.startedAt),
    actions: [tr`incident ${RAID_STAGE_LABELS[record.stage]}`, ...(record.dryRun ? [tr`simulare`] : [])],
    result: record.stage === "resolved"
      ? tr`incident inchis; participanti sanctionati: ${sanctioned}/${record.participants.length}`
      : tr`incident activ in etapa ${RAID_STAGE_LABELS[record.stage]}; participanti: ${record.participants.length}`,
    severity: record.dryRun ? "info" : record.stage === "resolved" ? "warning" : "critical",
    evidence: `${record.triggerReason}${record.errors.length > 0 ? tr`; erori: ${record.errors.join(" | ")}` : ""}`
  });
}

export function projectPermissionRequest(record: PermissionRequestRecord): SecurityIncident {
  return securityIncident({
    incidentId: `approval:${record._id}`,
    module: "moderation-guard",
    source: "approval",
    at: dateOf(record.respondedAt ?? record.requestedAt),
    actorId: record.ownerId ?? record.requesterId,
    target: record.target ?? null,
    approvalId: record._id,
    actions: [record.type, record.action ?? tr`cerere`],
    result: tr`aprobare ${APPROVAL_STATUS_LABELS[record.status]}`,
    severity: record.status === "approved" ? "warning" : "info",
    evidence: record.reason ?? ""
  });
}

export function projectAdRequest(record: AdRequestRecord): SecurityIncident {
  return securityIncident({
    incidentId: `ad-request:${record._id}`,
    module: "ad-protection",
    source: "approval",
    at: dateOf(record.respondedAt ?? record.requestedAt),
    actorId: record.ownerId ?? record.requesterId,
    target: record.requesterId,
    approvalId: record._id,
    actions: [tr`reclama`],
    result: tr`aprobare ${APPROVAL_STATUS_LABELS[record.status]}`,
    severity: record.status === "approved" ? "warning" : "info",
    evidence: record.target ?? record.adText
  });
}

export function projectAdAttempts(record: AdAttemptRecord): SecurityIncident[] {
  return record.history.map((event, index) => {
    const removed = event.deleted !== false;
    const primary = removed ? tr`reclama stearsa` : tr`reclama detectata, NU a putut fi stearsa`;
    return securityIncident({
      incidentId: `ad-attempt:${record.guildId}:${record.userId}:${dateOf(event.at).getTime()}:${index}`,
      module: "ad-protection",
      source: "ad",
      at: dateOf(event.at),
      actorId: record.userId,
      target: record.userId,
      actions: event.warned ? [primary, tr`warn automat`] : [primary],
      result: event.warned ? tr`${primary} si warn emis` : primary,
      severity: removed && !event.warned ? "info" : "warning",
      evidence: event.summary
    });
  });
}
