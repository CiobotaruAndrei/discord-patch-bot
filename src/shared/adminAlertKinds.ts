export const ADMIN_ALERT_KINDS = [
  "boot:cron", "boot:fatal", "boot:housekeeping", "boot:migrations", "boot:outbox",
  "cb", "drift",
  "cron:fatal", "cron:lock", "cron:timeout",
  "database:backup-failed",
  "discord:digest-channel-disabled", "discord:discounts-channel-disabled", "discord:dlc-channel-disabled",
  "discord:future-release-channel-disabled", "discord:player-count-channel-disabled", "discord:updates-channel-disabled",
  "discord:youtube-channel", "discord:youtube-route",
  "guilds:departed-cleanup",
  "http:listen",
  "moderation:appealed-timeout", "moderation:cleanup-failed", "moderation:cleanup-periodic", "moderation:temporary-ban",
  "outbox:deadletter-write", "outbox:delete", "outbox:mark-sent", "outbox:recovery-read",
  "process:uncaughtException", "process:unhandledRejection",
  "report:bug", "report:complaint",
  "security:access-code", "security:ad-protection", "security:anti-raid", "security:bot-observation-burst",
  "security:bot-webhook-observation", "security:channel-delete", "security:channel-update", "security:guild-member-add",
  "security:lock-recovery", "security:member-role-update", "security:message-create", "security:message-update",
  "security:owner-intervention-required", "security:permission-delegation", "security:protected-resource",
  "security:protection-channel", "security:role-create", "security:role-update", "security:webhook-guard", "security:webhook-update",
  "slash:register-failed",
  "youtube:source"
] as const;

export type AdminAlertKind = (typeof ADMIN_ALERT_KINDS)[number];
