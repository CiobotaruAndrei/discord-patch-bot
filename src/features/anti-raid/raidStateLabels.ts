import { type DeferredText, msg } from "../../shared/language/botLanguage.js";
import type { RaidParticipant, RaidStage } from "./antiRaidIncidentTypes.js";

export const RAID_STAGE_LABELS: Record<RaidStage, DeferredText> = {
  suspected: msg("suspectat"),
  confirmed: msg("confirmat"),
  containment: msg("izolare"),
  cleanup: msg("curatare"),
  recovery: msg("restaurare"),
  resolved: msg("inchis")
};

export const PARTICIPANT_STATE_LABELS: Record<RaidParticipant["state"], DeferredText> = {
  pending: msg("in curs"),
  stopped: msg("sanctionat"),
  failed: msg("nesanctionabil")
};
