import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import type { SecurityDeps } from "../protection-settings/securityInteractionContracts.js";
export const SECURITY_HANDLER_KEYS = [
  "OperationJournalModel",
  "ChannelLockRecoveryModel",
  "GuildModel",
  "NewAccountAlertDeliveryModel",
  "PermissionRequestModel",
  "RaidIncidentModel",
  "AdRequestModel",
  "AdAttemptModel",
  "captureRaidBaseline",
  "captureWebhookBaseline",
  "checkChannelPermissions",
  "formatUserError",
  "getGuildSettings",
  "logger",
  "safeDefer",
  "safeEdit"
] as const;

export type SecurityKeysProof = Proven<ExactKeys<SecurityDeps, typeof SECURITY_HANDLER_KEYS>>;
