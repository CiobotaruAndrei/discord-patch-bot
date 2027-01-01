import { observeConfirmedBotAction } from "../../../features/account-security/botObservationRepository.js";
import { createServerEventLogRuntime } from "../../../features/admin-records/serverEventLogRuntime.js";
import { createMassModerationRuntime } from "../../../features/mass-moderation/massModerationRuntime.js";
import type { GatewayEventModule } from "../../lifecycle/gatewayEvents/gatewayEventModule.js";
import { serverEventLogEvents } from "../../lifecycle/gatewayEvents/serverEventLogEvents.js";
import { adaptMassModerationGuild } from "../massModerationGuildAdapter.js";
import type { ProtectionContext } from "./protectionContext.js";

export function startServerEventLogAndMassModeration(context: ProtectionContext): GatewayEventModule {
  const { mongo, approvals, moderationGuardAlert } = context;
  const { logger } = mongo;
  const massModeration = createMassModerationRuntime({
    retrySanctionLater: context.unfinishedSanctions.remember,
    MassModerationModel: mongo.MassModerationModel,
    gate: {
      readSituation: context.moderationGuardGate.readSituation,
      consumeApprovals: (guildId, actorId, slices) => approvals.consumeAll(
        guildId,
        "moderation-mass",
        actorId,
        slices.map(slice => ({ target: actorId, action: slice.action, amount: slice.amount }))
      )
    },
    publish: context.publishToRequestChannel,
    recordAudit: context.recordAudit,
    logger
  });

  return serverEventLogEvents(createServerEventLogRuntime({
    GuildAuditLogModel: mongo.GuildAuditLogModel,
    logger,
    observeBotAction: (guildId, actorId, auditEntryId, kind, at) =>
      observeConfirmedBotAction(mongo.GuildModel, moderationGuardAlert, guildId, actorId, auditEntryId, kind, at),
    observeMassModeration: async ({ guild, actorId, auditId, targetId, action, at, reason }) => {
      const adapted = adaptMassModerationGuild(guild);
      return adapted ? massModeration.handleModerationAction(adapted, actorId, { auditId, targetId, action, at, reason }) : undefined;
    }
  }));
}
