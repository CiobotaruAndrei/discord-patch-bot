import { createPermissionDelegationRuntime } from "../../../features/permission-delegation/permissionDelegationRuntime.js";
import type { GatewayEventModule } from "../../lifecycle/gatewayEvents/gatewayEventModule.js";
import { permissionDelegationEvents } from "../../lifecycle/gatewayEvents/permissionDelegationEvents.js";
import type { ProtectionContext } from "./protectionContext.js";

export function startPermissionDelegation(context: ProtectionContext): GatewayEventModule {
  return permissionDelegationEvents(createPermissionDelegationRuntime({
    retrySanctionLater: context.unfinishedSanctions.remember,
    GuildModel: context.mongo.GuildModel,
    GuildAuditLogModel: context.mongo.GuildAuditLogModel,
    adminAlert: context.moderationGuardAlert,
    metrics: context.recorders.permissionDelegation,
    guard: context.moderationGuardGate,
    sanctionContext: context.sanctionContext,
    logger: context.mongo.logger,
    rememberPermitted: context.rememberPermitted,
    reportRaidActor: context.antiRaidRuntime.escalateActor
  }));
}
