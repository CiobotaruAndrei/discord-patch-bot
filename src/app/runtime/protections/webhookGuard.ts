import { createFailureLog } from "../../../shared/failureLog.js";
import { createWebhookGuardRuntime } from "../../../features/webhook-guard/webhookGuardRuntime.js";
import type { WebhookGuardRuntime } from "../../../features/webhook-guard/webhookGuardRuntime.js";
import { fieldAt, identifierAt } from "../../../shared/discordGuildReading.js";
import { trackChanges } from "../../../features/change-review/handledChanges.js";
import { callMethod, hasMethod } from "../../../shared/objectMethods.js";
import { adaptWebhookGuardChannel, readGuildWebhookBaseline } from "../webhookGuardChannelAdapter.js";
import type { ProtectionContext } from "./protectionContext.js";

export function createWebhookGuard(context: ProtectionContext): WebhookGuardRuntime<unknown> {
  const { approvals, antiRaidRuntime, guildOf } = context;
  const guard = createWebhookGuardRuntime({
    retrySanctionLater: context.unfinishedSanctions.remember,
    WebhookSnapshotModel: context.mongo.WebhookSnapshotModel,
    gate: {
      readSituation: context.moderationGuardGate.readSituation,
      consumeApproval: async (guildId, actorId, channelId, action, webhookId, change) => {
        const onWebhook = action === "create"
          ? null
          : await approvals.consume(guildId, "webhook", actorId, { target: webhookId, action }, undefined, { change });
        return onWebhook ?? approvals.consume(guildId, "webhook", actorId, { target: channelId, action }, undefined, { change });
      }
    },
    publish: context.publishToRequestChannel,
    recordAudit: context.recordAudit,
    rememberRecreated: context.rememberRecreated,
    rememberPermitted: context.rememberPermitted,
    reportRaidActor: antiRaidRuntime.escalateActor,
    reportRaidWebhook: antiRaidRuntime.observeRaidWebhook,
    logger: context.mongo.logger
  });
  const failures = createFailureLog(context.mongo.logger, "WEBHOOK_GUARD");

  return {
    handleWebhookUpdate: async channel => {
      const guildId = identifierAt(fieldAt(channel, "guild"), "id");
      const tracker = guildId ? trackChanges(context.handledChanges, guildId) : undefined;
      const adapted = adaptWebhookGuardChannel(channel, undefined, undefined, { tracker });
      if (!adapted) return;
      const outcome = await guard.handleWebhookUpdate(adapted);
      if (outcome.kind !== "guard-unavailable") await tracker?.settle();
    },
    handleChannelCreate: async channel => {
      const guildId = identifierAt(fieldAt(channel, "guild"), "id");
      const channelId = identifierAt(channel, "id");
      if (!guildId || !channelId || !hasMethod(channel, "fetchWebhooks")) return;
      await guard.handleChannelCreate(guildId, channelId);
    },
    async reviewMissedChanges(guildId, since) {
      const guild = guildOf(guildId);
      const channels = await readGuildWebhookBaseline(guild, failures);
      if (!channels) return false;
      let complete = true;
      for (const channelId of await guard.channelsToReview(guildId, channels)) {
        const tracker = trackChanges(context.handledChanges, guildId);
        const adapted = adaptWebhookGuardChannel(callMethod(fieldAt(guild, "channels", "cache"), "get", channelId), undefined, undefined, {
          tracker, missed: { since, settled: entryIds => context.handledChanges.settled(guildId, entryIds) }
        });
        if (!adapted) continue;
        const outcome = await guard.reviewMissedChanges(adapted);
        if (outcome.kind === "guard-unavailable") complete = false;
        else await tracker.settle();
      }
      return complete;
    },
    captureBaseline: async guildId => {
      const guild = guildOf(guildId);
      return guild ? guard.captureGuildBaseline(guildId, await readGuildWebhookBaseline(guild, failures)) : false;
    }
  };
}
