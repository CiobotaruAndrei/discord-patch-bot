import { type DeferredText, msg } from "../../shared/language/botLanguage.js";
import type { PermissionRequestStatus } from "./permissionRequestTypes.js";

export const APPROVAL_STATUS_LABELS: Record<PermissionRequestStatus, DeferredText> = {
  pending: msg("in asteptare"),
  approved: msg("aprobata"),
  rejected: msg("respinsa"),
  used: msg("folosita"),
  expired: msg("expirata"),
  cancelled: msg("anulata")
};
