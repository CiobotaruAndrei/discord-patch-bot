import { ADMIN_ACCESS_HANDLER_KEYS } from "../../command-handlers/adminCommandAccessHandler.js";
import { AUDIT_LOG_HANDLER_KEYS } from "../../command-handlers/auditLogInteractionHandler.js";
import { BACKUP_HANDLER_KEYS } from "../../command-handlers/backupInteractionHandler.js";
import { PERMISSION_REQUEST_HANDLER_KEYS } from "../../command-handlers/permissionRequestInteractionHandler.js";
import { PROTECTED_RESOURCE_HANDLER_KEYS } from "../../command-handlers/protectedResourceInteractionHandler.js";
import { ANTI_RAID_HANDLER_KEYS } from "../../command-handlers/antiRaidInteractionHandler.js";
import { SECURITY_OVERVIEW_HANDLER_KEYS } from "../../command-handlers/securityOverviewHandler.js";
import { AD_PROTECTION_HANDLER_KEYS } from "../../command-handlers/adProtectionInteractionHandler.js";
import { CONFIGURATION_ADMIN_HANDLER_KEYS } from "../../command-handlers/guildConfigurationAdminHandler.js";
import { HEALTH_HANDLER_KEYS } from "../../command-handlers/healthInteractionHandler.js";
import { MAINTENANCE_HANDLER_KEYS } from "../../command-handlers/maintenanceInteractionHandler.js";
import { MODERATION_HANDLER_KEYS } from "../../command-handlers/moderationInteractionHandler.js";
import { MODERATION_APPEAL_HANDLER_KEYS } from "../../command-handlers/moderationAppealHandler.js";
import { SECURITY_HANDLER_KEYS } from "../../command-security/securityHandlerKeys.js";
import { SOURCE_STATUS_HANDLER_KEYS } from "../../command-handlers/sourcesStatusHandler.js";
import { chatInputOrButtonRoute, chatInputRoute } from "../commandHandler.js";
import type { DefineDescriptor, AnyCommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import attachAdminCommandAccessHandler from "../../command-handlers/adminCommandAccessHandler.js";
import attachAuditLogInteractionHandler from "../../command-handlers/auditLogInteractionHandler.js";
import attachBackupInteractionHandler from "../../command-handlers/backupInteractionHandler.js";
import attachPermissionRequestInteractionHandler from "../../command-handlers/permissionRequestInteractionHandler.js";
import attachProtectedResourceInteractionHandler from "../../command-handlers/protectedResourceInteractionHandler.js";
import attachAntiRaidInteractionHandler from "../../command-handlers/antiRaidInteractionHandler.js";
import attachSecurityOverviewHandler from "../../command-handlers/securityOverviewHandler.js";
import attachAdProtectionInteractionHandler from "../../command-handlers/adProtectionInteractionHandler.js";
import attachGuildConfigurationAdminHandler from "../../command-handlers/guildConfigurationAdminHandler.js";
import attachHealthInteractionHandler from "../../command-handlers/healthInteractionHandler.js";
import attachMaintenanceInteractionHandler from "../../command-handlers/maintenanceInteractionHandler.js";
import attachModerationInteractionHandler from "../../command-handlers/moderationInteractionHandler.js";
import attachModerationAppealHandler from "../../command-handlers/moderationAppealHandler.js";
import attachSecurityInteractionHandler from "../../command-handlers/securityInteractionHandler.js";
import attachSourcesStatusHandler from "../../command-handlers/sourcesStatusHandler.js";

export function adminDescriptors(
  define: DefineDescriptor
): readonly AnyCommandHandlerDescriptor[] {
  return [
    define({ id: "source-status", needs: SOURCE_STATUS_HANDLER_KEYS, domain: "admin", help: ["sources status"], build: context => chatInputRoute(attachSourcesStatusHandler.buildCommandHandler(context)) }),
    define({ id: "configuration-admin", needs: CONFIGURATION_ADMIN_HANDLER_KEYS, domain: "admin", help: ["reset-config", "admin-alerts"], build: context => chatInputRoute(attachGuildConfigurationAdminHandler.buildCommandHandler(context)) }),
    define({ id: "security", needs: SECURITY_HANDLER_KEYS, domain: "admin", help: ["lock-channel", "unlock-channel", "purge", "purge-amount", "new-account-alerts", "threat-protection", "moderation-guard"], build: context => chatInputRoute(attachSecurityInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "permission-request", needs: PERMISSION_REQUEST_HANDLER_KEYS, domain: "admin", help: ["permission-request", "permission-requests list"], build: context => chatInputOrButtonRoute(attachPermissionRequestInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "protected-resource", needs: PROTECTED_RESOURCE_HANDLER_KEYS, domain: "admin", help: ["protected-resource"], build: context => chatInputRoute(attachProtectedResourceInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "security-overview", needs: SECURITY_OVERVIEW_HANDLER_KEYS, domain: "admin", help: ["security-log", "security-status"], build: context => chatInputRoute(attachSecurityOverviewHandler.buildCommandHandler(context)) }),
    define({ id: "anti-raid", needs: ANTI_RAID_HANDLER_KEYS, domain: "admin", help: ["anti-raid status", "anti-raid participant-list", "anti-raid force-start", "anti-raid force-stop", "anti-raid participant-add", "anti-raid participant-remove", "anti-raid trusted-bot-add", "anti-raid trusted-bot-remove", "anti-raid trusted-bot-list"], build: context => chatInputRoute(attachAntiRaidInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "ad-protection", needs: AD_PROTECTION_HANDLER_KEYS, domain: "admin", help: ["ad request", "ad permissions", "ad attempts"], build: context => chatInputOrButtonRoute(attachAdProtectionInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "admin-access", needs: ADMIN_ACCESS_HANDLER_KEYS, domain: "admin", access: "owner", help: ["admin-command-access"], build: context => chatInputRoute(attachAdminCommandAccessHandler.buildCommandHandler(context)) }),
    define({ id: "moderation", needs: MODERATION_HANDLER_KEYS, domain: "admin", access: "mixed", help: ["timeout add", "timeout remove", "timeout list", "mute add", "mute remove", "mute list", "kick", "ban", "unban", "warn add", "warn remove", "warn list", "warn ban-limit"], build: context => chatInputRoute(attachModerationInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "moderation-appeal", needs: MODERATION_APPEAL_HANDLER_KEYS, domain: "admin", scope: "global", access: "mixed", help: ["contest", "contest-list"], autocomplete: ["contest server"], build: context => chatInputOrButtonRoute(attachModerationAppealHandler.buildCommandHandler(context)) }),
    define({ id: "backup", needs: BACKUP_HANDLER_KEYS, domain: "admin", help: ["backup"], build: context => chatInputRoute(attachBackupInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "audit-log", needs: AUDIT_LOG_HANDLER_KEYS, domain: "admin", help: ["bot-log", "server-log"], build: context => chatInputRoute(attachAuditLogInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "maintenance", needs: MAINTENANCE_HANDLER_KEYS, domain: "admin", help: ["maintenance"], build: context => chatInputRoute(attachMaintenanceInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "health", needs: HEALTH_HANDLER_KEYS, domain: "admin", help: ["health"], build: context => chatInputRoute(attachHealthInteractionHandler.buildCommandHandler(context)) }),
  ];
}
