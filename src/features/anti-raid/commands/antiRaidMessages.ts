"use strict";

import { discordMoment } from "../../../shared/discordMoment.js";

import type { RaidIncidentRecord, RaidParticipant } from "../antiRaidIncidentTypes.js";
import { PARTICIPANT_STATE_LABELS, RAID_STAGE_LABELS } from "../raidStateLabels.js";
import { tr } from "../../../shared/language/botLanguage.js";

function describeElapsed(ms: number): string {
  const seconds = Math.round(ms / 1_000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes}m ${seconds % 60}s` : `${minutes}m`;
  return minutes % 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes / 60}h`;
}

function describeParticipant(participant: RaidParticipant): string {
  const applied = participant.appliedSteps.length > 0 ? participant.appliedSteps.join(", ") : tr`niciuna`;
  const failed = participant.failedSteps.length > 0 ? tr`; esuate: ${participant.failedSteps.join(", ")}` : "";
  const error = participant.lastError ? tr`; ultima eroare: ${participant.lastError}` : "";
  const kind = participant.bot ? "bot" : tr`membru`;
  return tr`<@${participant.userId}> (${kind}, ${PARTICIPANT_STATE_LABELS[participant.state]}) — sanctiuni aplicate: ${applied}${failed}${error}`;
}

function countStopped(incident: RaidIncidentRecord): number {
  return incident.participants.filter(participant => participant.state === "stopped").length;
}

function countFailed(incident: RaidIncidentRecord): number {
  return incident.participants.filter(participant => participant.state === "failed").length;
}

export function participantLines(incident: RaidIncidentRecord): string[] {
  if (incident.participants.length === 0) return [];
  const failed = countFailed(incident);
  const header = tr`Incident \`${incident._id}\` — participanti: ${incident.participants.length}, opriti: ${countStopped(incident)}`;
  return [
    failed > 0 ? tr`${header}, nesanctionabili: ${failed}` : header,
    ...incident.participants.map(describeParticipant)
  ];
}

export function statusLines(incident: RaidIncidentRecord | null, safetyPeriodMs: number, now: number): string[] {
  if (!incident) return [];

  const lockedActive = incident.lockedChannels.filter(entry => !entry.restoredAt);
  const stopped = countStopped(incident);
  const failed = countFailed(incident);
  const elapsedSinceActivity = now - new Date(incident.lastActivityAt).getTime();
  const remainingSafety = Math.max(0, safetyPeriodMs - elapsedSinceActivity);
  const lockdownMs = incident.confirmedAt ? now - new Date(incident.confirmedAt).getTime() : 0;

  const lines = [
    tr`**Incident \`${incident._id}\`** — etapa: **${RAID_STAGE_LABELS[incident.stage]}**${incident.dryRun ? tr` (dry-run)` : ""}${incident.manual ? tr` (pornit manual)` : ""}`,
    tr`Motiv: ${incident.triggerReason || "-"}`,
    tr`Inceput: ${discordMoment(incident.startedAt)}; confirmat: ${discordMoment(incident.confirmedAt)}; inchis: ${discordMoment(incident.resolvedAt)}`,
    tr`Canale blocate acum: ${lockedActive.length > 0 ? lockedActive.map(entry => `<#${entry.channelId}>`).join(", ") : tr`niciunul`}`,
    tr`Participanti: ${incident.participants.length} (opriti: ${stopped}, nesanctionabili: ${failed}, ramasi: ${incident.participants.length - stopped - failed})`,
    tr`Durata lockdown-ului: ${incident.confirmedAt ? describeElapsed(lockdownMs) : "-"}`,
    tr`Timp ramas din perioada de siguranta: ${incident.stage === "resolved" ? "-" : describeElapsed(remainingSafety)}`,
    tr`Restaurare: ${incident.restoreProgress}%`
  ];

  if (incident.pendingActions.length > 0) lines.push(tr`Operatiuni ramase: ${incident.pendingActions.join("; ")}`);
  if (incident.errors.length > 0) {
    lines.push(tr`Erori (${incident.errors.length}), ultimele:`);
    lines.push(...incident.errors.slice(-5).map(error => `  - ${error}`));
  }
  return lines;
}
