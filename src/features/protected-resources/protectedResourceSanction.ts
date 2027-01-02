"use strict";

import type { ResourceChangeAction } from "../resource-state/resourceState.js";
import { describeSanctionOutcome } from "../moderation-guard/elevatedRoleSanction.js";

import type { SanctionOutcome } from "../moderation-guard/elevatedRoleSanction.js";
import { msg, tr, translated, type DeferredText } from "../../shared/language/botLanguage.js";

interface IncidentReport {
  actorId: string | null;
  resourceLabel: string;
  actions: readonly ResourceChangeAction[];
  restored: boolean;
  recreatedId: string | null;
  outcome: SanctionOutcome;
}

const ACTION_LABELS: Record<ResourceChangeAction, DeferredText> = {
  delete: msg("stergere"),
  rename: msg("redenumire"),
  move: msg("mutare"),
  reposition: msg("schimbare de pozitie"),
  permissions: msg("modificare de permisiuni")
};

export function describeChanges(actions: readonly ResourceChangeAction[]): string {
  return actions.map(action => translated(ACTION_LABELS[action])).join(", ");
}

export function renderIncident(report: IncidentReport): string {
  const actions = describeChanges(report.actions);
  const lines = [
    report.actorId
      ? tr`<@${report.actorId}> a modificat o resursa protejata fara aprobare.`
      : tr`O resursa protejata a fost modificata fara aprobare, iar autorul nu a putut fi confirmat.`,
    tr`Resursa: ${report.resourceLabel}`,
    tr`Motiv: ${actions || tr`modificare neautorizata`} fara aprobare activa de tip protected-resource-change`,
    report.recreatedId
      ? tr`Resursa a fost recreata din snapshot cu ID nou \`${report.recreatedId}\`; mesajele, invitatiile si referintele vechi nu pot fi recuperate.`
      : report.restored
        ? tr`Modificarea a fost restaurata din snapshot.`
        : tr`Modificarea NU a putut fi restaurata; verificare manuala necesara.`,
    describeSanctionOutcome(report.outcome)
  ];
  return lines.join("\n");
}
