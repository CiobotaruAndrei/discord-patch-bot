"use strict";

import { RAID_STAGE_LABELS } from "./raidStateLabels.js";
import { isOneOf } from "../../shared/unknownValues.js";

import type { RaidStage } from "./antiRaidIncidentTypes.js";
import { tr, translated } from "../../shared/language/botLanguage.js";

export const RAID_INTERVENTION_STAGES = ["confirmed", "containment", "cleanup", "recovery"] as const;
type RaidInterventionStage = (typeof RAID_INTERVENTION_STAGES)[number];

function isInterventionStage(stage: string) {
  return isOneOf(RAID_INTERVENTION_STAGES, stage);
}

export type AntiRaidStopDecision =
  | { kind: "allowed"; incidentId: string; stage: RaidInterventionStage }
  | { kind: "no-incident" }
  | { kind: "stage-too-early"; incidentId: string; stage: RaidStage };

export function decideAntiRaidStop(incident: { _id: string; stage: RaidStage } | null): AntiRaidStopDecision {
  if (!incident) return { kind: "no-incident" };
  if (!isInterventionStage(incident.stage)) {
    return { kind: "stage-too-early", incidentId: incident._id, stage: incident.stage };
  }
  return { kind: "allowed", incidentId: incident._id, stage: incident.stage };
}

export function describeAntiRaidStopRefusal(decision: AntiRaidStopDecision): string | null {
  if (decision.kind === "no-incident") {
    return tr`Protectia anti-raid nu poate fi oprita: nu exista niciun incident activ. `
      + tr`Oprirea e prevazuta pentru situatia in care un raid confirmat a fost tratat si serverul trece prin recovery, `
      + tr`nu ca dezactivare generala a protectiei.`;
  }
  if (decision.kind === "stage-too-early") {
    return tr`Protectia anti-raid nu poate fi oprita: incidentul \`${decision.incidentId}\` e in etapa **${RAID_STAGE_LABELS[decision.stage]}**, `
      + tr`nu intr-una de interventie (${RAID_INTERVENTION_STAGES.map(stage => translated(RAID_STAGE_LABELS[stage])).join(", ")}). `
      + tr`Un incident doar suspectat inca se evalueaza; oprirea acum ar lasa serverul fara protectie exact in fereastra `
      + tr`in care raidul se confirma.`;
  }
  return null;
}
