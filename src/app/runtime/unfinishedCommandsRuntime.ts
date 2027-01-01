import { createUnfinishedChannelLockSettlement, decodeChannelLockIntent } from "../../features/channel-lock/unfinishedChannelLock.js";
import { setLockedChannelPermissionState } from "../../features/channel-lock/lockedChannelsRepository.js";
import { createAcceptedAppealLift } from "../../features/moderation/acceptedAppealLift.js";
import { createModerationCaseRepository } from "../../features/moderation/moderationCaseRepository.js";
import { createModerationStore } from "../../features/moderation/moderationStore.js";
import { decodeSanctionIntent } from "../../features/moderation/sanctionIntent.js";
import { createUnfinishedAppealLiftSettlement, decodeAppealLiftIntent } from "../../features/moderation/unfinishedAppealLift.js";
import { createUnfinishedSanctionSettlement } from "../../features/moderation/unfinishedSanction.js";
import { createUnfinishedCommandSettlement, INTENT_SCHEMA_VERSION } from "../../features/operation-journal/unfinishedCommands.js";
import { cachedGuild } from "../../shared/discordGuildReading.js";
import { asyncMethodOf } from "../../shared/objectMethods.js";
import type { RecoverPendingResult } from "../../shared/operationJournalContracts.js";
import type { RuntimeServices, SchedulerMongoContext } from "../appRuntimeContracts.js";

interface UnfinishedCommandsRuntimeDeps {
  mongo: Pick<SchedulerMongoContext, "GuildModel" | "GuildModerationModel" | "ModerationCaseModel" | "OperationJournalModel" | "guildLanguages" | "logger">;
  client: Pick<RuntimeServices["client"], "channels" | "users">;
}

export function createUnfinishedCommandsRuntime({ mongo, client }: UnfinishedCommandsRuntimeDeps): () => Promise<RecoverPendingResult> {
  const { logger, guildLanguages } = mongo;
  const cases = createModerationCaseRepository(mongo.ModerationCaseModel);
  const GuildModel = createModerationStore(mongo.GuildModel, mongo.GuildModerationModel);
  const settleSanction = createUnfinishedSanctionSettlement({
    cases, GuildModel, logger,
    readGuild: guildId => cachedGuild(client, guildId),
    readUsers: () => client.users
  });
  const settleAppealLift = createUnfinishedAppealLiftSettlement({
    cases, logger,
    liftAppealed: createAcceptedAppealLift({ cases, GuildModel }),
    readGuild: guildId => cachedGuild(client, guildId),
    sendPrivately: async (userId, payload) => asyncMethodOf(client.users, "send")?.(userId, payload)
  });
  const settleChannelLock = createUnfinishedChannelLockSettlement({
    logger,
    fetchChannel: async channelId => (await client.channels.fetch(channelId, { force: true })) ?? null,
    persistState: (guildId, channelId, previous, locked) => setLockedChannelPermissionState(mongo.GuildModel, guildId, channelId, previous, locked)
  });
  const inGuildLanguage = <Intent extends { guildId: string }>(settle: (intent: Intent) => Promise<void>) =>
    (intent: Intent): Promise<void> => guildLanguages.runLoaded(intent.guildId, () => settle(intent));

  return createUnfinishedCommandSettlement(mongo, {
    sanction: { schemaVersion: INTENT_SCHEMA_VERSION, decode: decodeSanctionIntent, execute: inGuildLanguage(settleSanction) },
    "appeal-lift": { schemaVersion: INTENT_SCHEMA_VERSION, decode: decodeAppealLiftIntent, execute: inGuildLanguage(settleAppealLift) },
    "channel-lock": { schemaVersion: INTENT_SCHEMA_VERSION, decode: decodeChannelLockIntent, execute: inGuildLanguage(settleChannelLock) }
  });
}
