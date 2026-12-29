import { createAuditEntryClaim } from "../../../features/protected-resources/auditEntryClaim.js";
import { createProtectedResourceRuntime } from "../../../features/protected-resources/protectedResourceRuntime.js";
import type { GatewayEventModule } from "../../lifecycle/gatewayEvents/gatewayEventModule.js";
import { protectedResourceEvents } from "../../lifecycle/gatewayEvents/protectedResourceEvents.js";
import type { ProtectionContext } from "./protectionContext.js";
import { structureRaidSignal } from "./structureRaidSignal.js";

export function startProtectedResources(context: ProtectionContext): GatewayEventModule {
  const { mongo, approvals } = context;
  const signalStructureChange = structureRaidSignal(context);
  return protectedResourceEvents(createProtectedResourceRuntime({
    ProtectedResourceModel: mongo.ProtectedResourceModel,
    guard: {
      readSituation: context.moderationGuardGate.readSituation,
      consumeResourceApproval: (guildId, requesterId, resourceId, actions) => approvals.consumeAll(
        guildId,
        "protected-resource-change",
        requesterId,
        actions.map(action => ({ target: resourceId, action }))
      )
    },
    publish: context.publishToRequestChannel,
    signalAntiRaid: (guildId, resourceId, change) =>
      signalStructureChange(guildId, resourceId, { ...change, action: "delete", approvalChecked: true }),
    reportRaidActor: context.antiRaidRuntime.escalateActor,
    rememberRecreated: context.rememberRecreated,
    rememberPermitted: context.rememberPermitted,
    logger: mongo.logger
  }), createAuditEntryClaim(mongo.AuditEntryClaimModel), context.ownStructureChanges);
}
