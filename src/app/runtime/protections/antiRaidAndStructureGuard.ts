import { batchTarget } from "../../../features/moderation-guard/permissionRequestTypes.js";
import { createServerStructureGuardRuntime } from "../../../features/server-structure/serverStructureGuardRuntime.js";
import { antiRaidEvents } from "../../lifecycle/gatewayEvents/antiRaidEvents.js";
import type { GatewayEventModule } from "../../lifecycle/gatewayEvents/gatewayEventModule.js";
import type { ProtectionContext } from "./protectionContext.js";
import { structureRaidSignal } from "./structureRaidSignal.js";

export function startAntiRaidAndStructureGuard(context: ProtectionContext): GatewayEventModule {
  const { approvals, protectedResources } = context;
  return antiRaidEvents(context.antiRaidRuntime, createServerStructureGuardRuntime({
    gate: {
      readSituation: context.moderationGuardGate.readSituation,
      consumeApproval: async (guildId, actorId, resourceId, action, resourceKind) =>
        await approvals.consume(guildId, "server-structure", actorId, { target: resourceId, action })
          ?? approvals.consume(guildId, "server-structure", actorId, { target: batchTarget(resourceKind), action, resourceKind })
    },
    publish: context.publishToRequestChannel,
    recordAudit: context.recordAudit,
    signalAntiRaid: structureRaidSignal(context),
    isProtectedResource: async (guildId, resourceId) => await protectedResources.read(guildId, resourceId) !== null,
    reportRaidActor: context.antiRaidRuntime.escalateActor,
    rememberRecreated: context.rememberRecreated,
    logger: context.mongo.logger
  }), context.ownStructureChanges, context.observeOwnerChange);
}
