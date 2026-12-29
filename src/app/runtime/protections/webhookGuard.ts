import { createWebhookGuardRuntime } from "../../../features/webhook-guard/webhookGuardRuntime.js";
import type { WebhookGuardRuntime } from "../../../features/webhook-guard/webhookGuardRuntime.js";
import { fieldAt, identifierAt } from "../../../shared/discordGuildReading.js";
import { hasMethod } from "../../../shared/objectMethods.js";
import { adaptWebhookGuardChannel, readGuildWebhookBaseline } from "../webhookGuardChannelAdapter.js";
import type { ProtectionContext } from "./protectionContext.js";

export function createWebhookGuard(context: ProtectionContext): WebhookGuardRuntime<unknown> {
  const { approvals, antiRaidRuntime, guildOf } = context;
  const guard = createWebhookGuardRuntime({
    WebhookSnapshotModel: context.mongo.WebhookSnapshotModel,
    gate: {
      readSituation: context.moderationGuardGate.readSituation,
      consumeApproval: async (guildId, actorId, channelId, action, webhookId) => {
        const onWebhook = action === "create"
          ? null
          : await approvals.consume(guildId, "webhook", actorId, { target: webhookId, action });
        return onWebhook ?? approvals.consume(guildId, "webhook", actorId, { target: channelId, action });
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

  return {
    handleWebhookUpdate: async channel => {
      const adapted = adaptWebhookGuardChannel(channel);
      if (adapted) await guard.handleWebhookUpdate(adapted);
    },
    handleChannelCreate: async channel => {
      const guildId = identifierAt(fieldAt(channel, "guild"), "id");
      const channelId = identifierAt(channel, "id");
      if (!guildId || !channelId || !hasMethod(channel, "fetchWebhooks")) return;
      await guard.handleChannelCreate(guildId, channelId);
    },
    captureBaseline: async guildId => {
      const guild = guildOf(guildId);
      return guild ? guard.captureGuildBaseline(guildId, await readGuildWebhookBaseline(guild)) : false;
    }
  };
}
