import { batchTarget } from "../../../features/moderation-guard/permissionRequestTypes.js";
import { createServerStructureGuardRuntime } from "../../../features/server-structure/serverStructureGuardRuntime.js";
import { antiRaidEvents } from "../../lifecycle/gatewayEvents/antiRaidEvents.js";
import type { GatewayEventModule } from "../../lifecycle/gatewayEvents/gatewayEventModule.js";
import { createMissedStructureReview } from "./missedStructureReview.js";
import type { ProtectionContext } from "./protectionContext.js";
import { structureRaidSignal } from "./structureRaidSignal.js";

export function startAntiRaidAndStructureGuard(context: ProtectionContext): GatewayEventModule & { reviewMissedChanges: (guildId: string, since: number, until: number) => Promise<boolean> } {
  const { approvals, protectedResources } = context;
  const structureGuard = createServerStructureGuardRuntime({
    retrySanctionLater: context.unfinishedSanctions.remember,
    retryRefillLater: context.unfinishedRefills.remember,
    gate: {
      readSituation: context.moderationGuardGate.readSituation,
      consumeApproval: async (guildId, actorId, resourceId, action, resourceKind, change) =>
        (change.entryId ? await approvals.spentOn(guildId, change.entryId) : null)
          ?? await approvals.consume(guildId, "server-structure", actorId, { target: resourceId, action }, undefined, { change })
          ?? approvals.consume(guildId, "server-structure", actorId, { target: batchTarget(resourceKind), action, resourceKind }, undefined, { change })
    },
    publish: context.publishToRequestChannel,
    recordAudit: context.recordAudit,
    signalAntiRaid: structureRaidSignal(context),
    isProtectedResource: async (guildId, resourceId) => await protectedResources.read(guildId, resourceId) !== null,
    reportRaidActor: context.antiRaidRuntime.escalateActor,
    rememberRecreated: context.rememberRecreated,
    logger: context.mongo.logger
  });
  return {
    ...antiRaidEvents(context.antiRaidRuntime, structureGuard, context.ownStructureChanges, context.observeOwnerChange, context.observedStructureChanges, context.handledChanges),
    reviewMissedChanges: createMissedStructureReview(context, structureGuard)
  };
}
