import { chatInputOrButtonRoute, chatInputRoute } from "../../command-routing/commandHandler.js";
import type { CommandHandlerDescriptor } from "../commandHandlerDescriptors.js";
import { buildFromServices } from "../../../shared/serviceComposition.js";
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

export function adminDescriptors(): readonly CommandHandlerDescriptor[] {
  return [
    { id: "source-status", domain: "admin", build: services => chatInputRoute(buildFromServices(attachSourcesStatusHandler.buildCommandHandler, services)) },
    { id: "configuration-admin", domain: "admin", build: services => chatInputRoute(buildFromServices(attachGuildConfigurationAdminHandler.buildCommandHandler, services)) },
    { id: "security", domain: "admin", build: services => chatInputRoute(buildFromServices(attachSecurityInteractionHandler.buildCommandHandler, services)) },
    { id: "permission-request", domain: "admin", build: services => chatInputOrButtonRoute(buildFromServices(attachPermissionRequestInteractionHandler.buildCommandHandler, services)) },
    { id: "protected-resource", domain: "admin", build: services => chatInputRoute(buildFromServices(attachProtectedResourceInteractionHandler.buildCommandHandler, services)) },
    { id: "security-overview", domain: "admin", build: services => chatInputRoute(buildFromServices(attachSecurityOverviewHandler.buildCommandHandler, services)) },
    { id: "anti-raid", domain: "admin", build: services => chatInputRoute(buildFromServices(attachAntiRaidInteractionHandler.buildCommandHandler, services)) },
    { id: "ad-protection", domain: "admin", build: services => chatInputOrButtonRoute(buildFromServices(attachAdProtectionInteractionHandler.buildCommandHandler, services)) },
    { id: "admin-access", domain: "admin", build: services => chatInputRoute(buildFromServices(attachAdminCommandAccessHandler.buildCommandHandler, services)) },
    { id: "moderation", domain: "admin", build: services => chatInputRoute(buildFromServices(attachModerationInteractionHandler.buildCommandHandler, services)) },
    { id: "moderation-appeal", domain: "admin", build: services => chatInputOrButtonRoute(buildFromServices(attachModerationAppealHandler.buildCommandHandler, services)) },
    { id: "backup", domain: "admin", build: services => chatInputRoute(buildFromServices(attachBackupInteractionHandler.buildCommandHandler, services)) },
    { id: "audit-log", domain: "admin", build: services => chatInputRoute(buildFromServices(attachAuditLogInteractionHandler.buildCommandHandler, services)) },
    { id: "maintenance", domain: "admin", build: services => chatInputRoute(buildFromServices(attachMaintenanceInteractionHandler.buildCommandHandler, services)) },
    { id: "health", domain: "admin", build: services => chatInputRoute(buildFromServices(attachHealthInteractionHandler.buildCommandHandler, services)) },
  ];
}
