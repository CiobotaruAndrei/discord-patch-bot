import { createFailureLog } from "../../../shared/failureLog.js";
import { timeNow } from "../../../shared/clock.js";
import type { MetricRecorders } from "../../../shared/metricRecorderPorts.js";
import type { createReputationEngine } from "../../../features/threat-inspection/reputationEngine.js";
import { createRepeatedAlertNotices } from "../../../features/threat-inspection/repeatedNotices.js";
import { recordServerAuditEntry } from "../../../features/admin-records/auditLogRepository.js";
import { createPermissionRequestRepository } from "../../../features/moderation-guard/permissionRequestRepository.js";
import { createUnfinishedRefills } from "../../../features/resource-state/unfinishedRefills.js";
import { createUnfinishedSanctions } from "../../../features/moderation-guard/unfinishedSanctions.js";
import { createModerationGuardGate } from "../../../features/permission-delegation/moderationGuardGate.js";
import { createProtectedResourceRepository } from "../../../features/protected-resources/protectedResourceRepository.js";
import { cachedGuild } from "../../../shared/discordGuildReading.js";
import type { GatewayMongoContext, RuntimeServices, ScraperRuntime } from "../../appRuntimeContracts.js";
import { createAntiRaidGatewayRuntime } from "../antiRaidGatewayRuntime.js";
import { createModerationGuardAlerts } from "../moderationGuardAlerts.js";
import { createHandledChanges } from "../../../features/change-review/handledChanges.js";
import { createObservedStructureChanges } from "../observedStructureChanges.js";
import { UNAPPROVED_STRUCTURE_REASON } from "../../../features/server-structure/serverStructureGuardRuntime.js";
import { translated } from "../../../shared/language/botLanguage.js";
import { createStructureRestorer } from "../structureRestorer.js";
import { createOwnStructureChanges } from "../ownStructureChanges.js";
import { createProtectionAlertPublisher } from "../protectionAlertPublisher.js";
import { adaptSanctionServer } from "../sanctionActorAdapter.js";

type ReputationEngineInput = Parameters<typeof createReputationEngine>[0];

export type ProtectionInput = {
  readonly mongo: GatewayMongoContext;
  readonly client: RuntimeServices["client"];
  readonly recorders: MetricRecorders;
  readonly inspectContent: RuntimeServices["contentInspection"]["inspect"];
  readonly scrapers: ScraperRuntime;
  readonly crypto: { randomBytes: (size: number) => Buffer };
  readonly onThreatDetails: ReputationEngineInput["onDetails"];
  readonly onThreatFailure: ReputationEngineInput["onFailure"];
};

export function createProtectionContext(input: ProtectionInput) {
  const { mongo, client } = input;
  const { logger, env, adminAlert } = mongo;
  const failures = createFailureLog(logger, "MODERATION_GUARD");
  const guildOf = (guildId: string) => cachedGuild(client, guildId);
  const protectedResources = createProtectedResourceRepository(mongo.ProtectedResourceModel);
  const ownStructureChanges = createOwnStructureChanges();
  const { antiRaidRuntime, rememberRecreated, rememberPermitted } = createAntiRaidGatewayRuntime({ mongo, client, protectedResources, ownStructureChanges });

  const publisherFor = (channelField: "adAlertChannelId" | "permissionRequestChannelId") =>
    createProtectionAlertPublisher({
      readChannelId: async guildId => (await mongo.getGuildSettings(guildId))?.[channelField],
      fetchChannel: async channelId => client.channels?.fetch?.(channelId),
      reportUndelivered: (guildId, body, subject) =>
        adminAlert("security:protection-channel", "Alerta unei protectii nu a ajuns in canalul ei", body, guildId, subject),
      logger
    });
  const publishToRequestChannel = publisherFor("permissionRequestChannelId");

  return {
    ...input,
    guildOf,
    protectedResources,
    ownStructureChanges,
    observedStructureChanges: createObservedStructureChanges(),
    unfinishedRefills: createUnfinishedRefills(),
    unfinishedSanctions: createUnfinishedSanctions(mongo.UnfinishedSanctionModel),
    handledChanges: createHandledChanges(mongo.AuditEntryClaimModel, logger),
    antiRaidRuntime,
    rememberRecreated,
    rememberPermitted: rememberPermitted.remember,
    observeOwnerChange: rememberPermitted,
    returnToCategory: async (guildId: string, categoryId: string, channelIds: readonly string[]) => {
      const guild = guildOf(guildId);
      return guild ? createStructureRestorer(guild, ownStructureChanges, () => translated(UNAPPROVED_STRUCTURE_REASON), failures).returnToCategory(categoryId, channelIds) : null;
    },
    publishToAdChannel: publisherFor("adAlertChannelId"),
    publishToRequestChannel,
    approvals: createPermissionRequestRepository(mongo.PermissionRequestModel, failures),
    moderationGuardGate: createModerationGuardGate({
      PermissionRequestModel: mongo.PermissionRequestModel,
      readGuildSettings: mongo.getGuildSettings,
      isRaidConfirmed: antiRaidRuntime.isRaidConfirmed,
      failures
    }),
    moderationGuardAlert: createModerationGuardAlerts({
      notices: createRepeatedAlertNotices(timeNow, env.ADMIN_ALERT_COOLDOWN_MS),
      readSettings: mongo.getGuildSettings,
      publish: publishToRequestChannel,
      adminAlert,
      failures
    }),
    sanctionContext: async (guildId: string) => adaptSanctionServer(guildOf(guildId)),
    recordAudit: async (guildId: string, entry: Parameters<typeof recordServerAuditEntry>[2]): Promise<void> => {
      await recordServerAuditEntry(mongo.GuildAuditLogModel, guildId, entry);
    }
  };
}

export type ProtectionContext = ReturnType<typeof createProtectionContext>;
