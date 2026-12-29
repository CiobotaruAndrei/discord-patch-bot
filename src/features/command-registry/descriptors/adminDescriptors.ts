import { ADMIN_ACCESS_HANDLER_KEYS } from "../../admin-access/commands/adminCommandAccessHandler.js";
import { AUDIT_LOG_HANDLER_KEYS } from "../../admin-records/commands/auditLogInteractionHandler.js";
import { BACKUP_HANDLER_KEYS } from "../../config-backup/commands/backupInteractionHandler.js";
import { PERMISSION_REQUEST_HANDLER_KEYS } from "../../moderation-guard/commands/permissionRequestInteractionHandler.js";
import { PROTECTED_RESOURCE_HANDLER_KEYS } from "../../protected-resources/commands/protectedResourceInteractionHandler.js";
import { ANTI_RAID_HANDLER_KEYS } from "../../anti-raid/commands/antiRaidInteractionHandler.js";
import { SECURITY_OVERVIEW_HANDLER_KEYS } from "../../security-overview/commands/securityOverviewHandler.js";
import { AD_PROTECTION_HANDLER_KEYS } from "../../ad-protection/commands/adProtectionInteractionHandler.js";
import { CONFIGURATION_ADMIN_HANDLER_KEYS } from "../../config-reset/commands/guildConfigurationAdminHandler.js";
import { HEALTH_HANDLER_KEYS } from "../../bot-status/commands/healthInteractionHandler.js";
import { MAINTENANCE_HANDLER_KEYS } from "../../bot-status/commands/maintenanceInteractionHandler.js";
import { MODERATION_HANDLER_KEYS } from "../../moderation/commands/moderationInteractionHandler.js";
import { MODERATION_APPEAL_HANDLER_KEYS } from "../../moderation/commands/moderationAppealHandler.js";
import { SECURITY_HANDLER_KEYS } from "../../protection-settings/commands/securityHandlerKeys.js";
import { SOURCE_STATUS_HANDLER_KEYS } from "../../bot-status/commands/sourcesStatusHandler.js";
import { chatInputOrButtonRoute, chatInputRoute } from "../../command-routing/commandHandler.js";
import type { DefineDescriptor, AnyCommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import attachAdminCommandAccessHandler from "../../admin-access/commands/adminCommandAccessHandler.js";
import attachAuditLogInteractionHandler from "../../admin-records/commands/auditLogInteractionHandler.js";
import attachBackupInteractionHandler from "../../config-backup/commands/backupInteractionHandler.js";
import attachPermissionRequestInteractionHandler from "../../moderation-guard/commands/permissionRequestInteractionHandler.js";
import attachProtectedResourceInteractionHandler from "../../protected-resources/commands/protectedResourceInteractionHandler.js";
import attachAntiRaidInteractionHandler from "../../anti-raid/commands/antiRaidInteractionHandler.js";
import attachSecurityOverviewHandler from "../../security-overview/commands/securityOverviewHandler.js";
import attachAdProtectionInteractionHandler from "../../ad-protection/commands/adProtectionInteractionHandler.js";
import attachGuildConfigurationAdminHandler from "../../config-reset/commands/guildConfigurationAdminHandler.js";
import attachHealthInteractionHandler from "../../bot-status/commands/healthInteractionHandler.js";
import attachMaintenanceInteractionHandler from "../../bot-status/commands/maintenanceInteractionHandler.js";
import attachModerationInteractionHandler from "../../moderation/commands/moderationInteractionHandler.js";
import attachModerationAppealHandler from "../../moderation/commands/moderationAppealHandler.js";
import attachSecurityInteractionHandler from "../../protection-settings/commands/securityInteractionHandler.js";
import attachSourcesStatusHandler from "../../bot-status/commands/sourcesStatusHandler.js";

export function adminDescriptors(
  define: DefineDescriptor
): readonly AnyCommandHandlerDescriptor[] {
  return [
    define({ id: "source-status", needs: SOURCE_STATUS_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachSourcesStatusHandler.buildCommandHandler(context)) }),
    define({ id: "configuration-admin", needs: CONFIGURATION_ADMIN_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachGuildConfigurationAdminHandler.buildCommandHandler(context)) }),
    define({ id: "security", needs: SECURITY_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachSecurityInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "permission-request", needs: PERMISSION_REQUEST_HANDLER_KEYS, domain: "admin", build: context => chatInputOrButtonRoute(attachPermissionRequestInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "protected-resource", needs: PROTECTED_RESOURCE_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachProtectedResourceInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "security-overview", needs: SECURITY_OVERVIEW_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachSecurityOverviewHandler.buildCommandHandler(context)) }),
    define({ id: "anti-raid", needs: ANTI_RAID_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachAntiRaidInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "ad-protection", needs: AD_PROTECTION_HANDLER_KEYS, domain: "admin", build: context => chatInputOrButtonRoute(attachAdProtectionInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "admin-access", needs: ADMIN_ACCESS_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachAdminCommandAccessHandler.buildCommandHandler(context)) }),
    define({ id: "moderation", needs: MODERATION_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachModerationInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "moderation-appeal", needs: MODERATION_APPEAL_HANDLER_KEYS, domain: "admin", build: context => chatInputOrButtonRoute(attachModerationAppealHandler.buildCommandHandler(context)) }),
    define({ id: "backup", needs: BACKUP_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachBackupInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "audit-log", needs: AUDIT_LOG_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachAuditLogInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "maintenance", needs: MAINTENANCE_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachMaintenanceInteractionHandler.buildCommandHandler(context)) }),
    define({ id: "health", needs: HEALTH_HANDLER_KEYS, domain: "admin", build: context => chatInputRoute(attachHealthInteractionHandler.buildCommandHandler(context)) }),
  ];
}
