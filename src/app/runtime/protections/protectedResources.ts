import { timeNow } from "../../../shared/clock.js";
import { createFailureLog } from "../../../shared/failureLog.js";
import { createProtectedResourceRuntime } from "../../../features/protected-resources/protectedResourceRuntime.js";
import type { GatewayEventModule } from "../../lifecycle/gatewayEvents/gatewayEventModule.js";
import { protectedResourceEvents } from "../../lifecycle/gatewayEvents/protectedResourceEvents.js";
import { trackChanges } from "../../../features/change-review/handledChanges.js";
import { adaptProtectedResourceGuild } from "../protectedResourceGuildAdapter.js";
import type { ProtectionContext } from "./protectionContext.js";
import { structureRaidSignal } from "./structureRaidSignal.js";

export function startProtectedResources(context: ProtectionContext): GatewayEventModule & { reviewMissedChanges: (guildId: string, since: number) => Promise<boolean> } {
  const { mongo, approvals } = context;
  const signalStructureChange = structureRaidSignal(context);
  const runtime = createProtectedResourceRuntime({
    retrySanctionLater: context.unfinishedSanctions.remember,
    retryRefillLater: context.unfinishedRefills.remember,
    ProtectedResourceModel: mongo.ProtectedResourceModel,
    guard: {
      readSituation: context.moderationGuardGate.readSituation,
      consumeResourceApproval: (guildId, requesterId, resourceId, actions, change) => approvals.consumeAll(
        guildId,
        "protected-resource-change",
        requesterId,
        actions.map(action => ({ target: resourceId, action })),
        undefined,
        change
      )
    },
    publish: context.publishToRequestChannel,
    signalAntiRaid: (guildId, resourceId, change) =>
      signalStructureChange(guildId, resourceId, { ...change, action: "delete", approvalChecked: true }),
    reportRaidActor: context.antiRaidRuntime.escalateActor,
    rememberRecreated: context.rememberRecreated,
    rememberPermitted: context.rememberPermitted,
    logger: mongo.logger
  });
  const failures = createFailureLog(mongo.logger, "PROTECTED_RESOURCE");
  return {
    ...protectedResourceEvents(runtime, context.handledChanges, context.ownStructureChanges),
    async reviewMissedChanges(guildId, since) {
      const guild = context.guildOf(guildId);
      let complete = true;
      for (const record of await context.protectedResources.list(guildId)) {
        const tracker = trackChanges(context.handledChanges, guildId);
        const adapted = adaptProtectedResourceGuild(guild, guildId, context.ownStructureChanges, failures, timeNow(), new Set(), {
          tracker, missed: { since: Math.max(since, record.addedAt.getTime()), settled: entryIds => context.handledChanges.settled(guildId, entryIds) }
        });
        const outcome = await runtime.reviewMissedChanges(adapted, record);
        if (outcome.kind === "guard-unavailable") complete = false;
        else if (outcome.kind !== "live-review-pending") await tracker.settle();
      }
      return complete;
    }
  };
}
