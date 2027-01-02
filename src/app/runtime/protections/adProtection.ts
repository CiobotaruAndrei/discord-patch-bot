import { idIfKnown } from "../../../shared/knownIds.js";
import { createAdProtectionRuntime } from "../../../features/ad-protection/adProtectionRuntime.js";
import { createAutomaticWarning } from "../../../features/moderation/automaticWarning.js";
import { createAttachmentBytesReader } from "../../../infra/http/attachmentBytes.js";
import { fieldAt, identifierAt } from "../../../shared/discordGuildReading.js";
import { adProtectionEvents } from "../../lifecycle/gatewayEvents/adProtectionEvents.js";
import type { GatewayEventModule } from "../../lifecycle/gatewayEvents/gatewayEventModule.js";
import type { ProtectionContext } from "./protectionContext.js";

export function startAdProtection(context: ProtectionContext): GatewayEventModule {
  const { mongo, client, guildOf, antiRaidRuntime } = context;
  return adProtectionEvents(createAdProtectionRuntime({
    AdRequestModel: mongo.AdRequestModel,
    AdAttemptModel: mongo.AdAttemptModel,
    fetchAttachmentBytes: createAttachmentBytesReader(),
    readGuildSettings: mongo.getGuildSettings,
    readOwnerId: guildId => identifierAt(guildOf(guildId), "ownerId"),
    isRaidConfirmed: antiRaidRuntime.isRaidConfirmed,
    issueWarn: createAutomaticWarning({
      GuildModel: mongo.GuildModel,
      ModerationCaseModel: mongo.ModerationCaseModel,
      OperationJournalModel: mongo.OperationJournalModel,
      readGuild: guildOf,
      readUsers: () => fieldAt(client, "users"),
      botUserId: () => idIfKnown(client.user?.id),
      logger: mongo.logger
    }),
    publish: context.publishToAdChannel,
    logger: mongo.logger
  }));
}
