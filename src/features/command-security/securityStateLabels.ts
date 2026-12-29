import { type DeferredText, msg } from "../../shared/language/botLanguage.js";
import type { RaidParticipant, RaidStage } from "./anti-raid/antiRaidIncidentTypes.js";
import type { PermissionRequestStatus } from "./permissions-and-delegation/permissionRequestTypes.js";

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

export const APPROVAL_STATUS_LABELS: Record<PermissionRequestStatus, DeferredText> = {
  pending: msg("in asteptare"),
  approved: msg("aprobata"),
  rejected: msg("respinsa"),
  used: msg("folosita"),
  expired: msg("expirata"),
  cancelled: msg("anulata")
};
