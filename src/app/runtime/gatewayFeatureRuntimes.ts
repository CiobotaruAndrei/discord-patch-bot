import { createProtectionAlertPublisher } from "./protectionAlertPublisher.js";
import { createSecurityRuntime } from "./securityRuntime.js";
import { createReputationEngine } from "../../features/threat-inspection/reputationEngine.js";
import { createPermissionDelegationRuntime } from "../../features/permission-delegation/permissionDelegationRuntime.js";
import { createModerationGuardGate } from "../../features/permission-delegation/moderationGuardGate.js";
import { createProtectedResourceRuntime } from "../../features/protected-resources/protectedResourceRuntime.js";
import { createWebhookGuardRuntime } from "../../features/webhook-guard/webhookGuardRuntime.js";
import type { WebhookGuardRuntime } from "../../features/webhook-guard/webhookGuardRuntime.js";
import { adaptWebhookGuardChannel, readGuildWebhookBaseline } from "./webhookGuardChannelAdapter.js";
import { createMassModerationRuntime } from "../../features/mass-moderation/massModerationRuntime.js";
import { adaptMassModerationGuild } from "./massModerationGuildAdapter.js";
import { createAttachmentBytesReader } from "../../infra/http/attachmentBytes.js";
import { adaptDelegationSanctionContext } from "./sanctionActorAdapter.js";
import { createServerStructureGuardRuntime } from "../../features/server-structure/serverStructureGuardRuntime.js";
import { createAuditEntryClaim } from "../../features/protected-resources/auditEntryClaim.js";
import type { ServerStructureGuardDeps, ServerStructureGuardRuntime } from "../../features/server-structure/serverStructureGuardRuntime.js";
import { cachedGuild, fieldAt, identifierAt } from "../../shared/discordGuildReading.js";
import { callMethod, hasMethod } from "../../shared/objectMethods.js";
import { createAdProtectionRuntime } from "../../features/ad-protection/adProtectionRuntime.js";
import { createAutomaticWarning } from "../../features/moderation/automaticWarning.js";
import type { AntiRaidRuntime } from "../../features/anti-raid/antiRaidRuntime.js";
import { createRepeatedAlertNotices } from "../../features/threat-inspection/repeatedNotices.js";
import { createModerationGuardAlerts } from "./moderationGuardAlerts.js";
import { createAntiRaidGatewayRuntime } from "./antiRaidGatewayRuntime.js";
import { createPermissionRequestRepository } from "../../features/moderation-guard/permissionRequestRepository.js";
import { batchTarget } from "../../features/moderation-guard/permissionRequestTypes.js";
import { createServerEventLogRuntime } from "../../features/admin-records/serverEventLogRuntime.js";
import { observeConfirmedBotAction } from "../../features/account-security/botObservationRepository.js";
import { recordServerAuditEntry } from "../../features/admin-records/auditLogRepository.js";
import { createNewAccountAlertDelivery, reconcileStuckNewAccountSends } from "../../features/account-security/newAccountAlertDedup.js";
import { loadYaraRuleset } from "../../features/threat-inspection/yaraRuleset.js";

import type { BotMetrics } from "../health/metricsTypes.js";
import type { MetricRecorders, ThreatSurfaceMetricRecorder } from "../../shared/metricRecorderPorts.js";
import { createReturningMemberTimeoutRuntime } from "../../features/moderation/returningMemberTimeout.js";
import type { GatewayEventModule } from "../lifecycle/gatewayEvents/gatewayEventModule.js";
import { adProtectionEvents } from "../lifecycle/gatewayEvents/adProtectionEvents.js";
import { antiRaidEvents } from "../lifecycle/gatewayEvents/antiRaidEvents.js";
import { permissionDelegationEvents } from "../lifecycle/gatewayEvents/permissionDelegationEvents.js";
import { protectedResourceEvents } from "../lifecycle/gatewayEvents/protectedResourceEvents.js";
import { returningMemberTimeoutEvents } from "../lifecycle/gatewayEvents/returningMemberTimeoutEvents.js";
import { securityEvents } from "../lifecycle/gatewayEvents/securityEvents.js";
import { serverEventLogEvents } from "../lifecycle/gatewayEvents/serverEventLogEvents.js";
import { webhookGuardEvents } from "../lifecycle/gatewayEvents/webhookGuardEvents.js";
import type { GatewayMongoContext, RuntimeServices, ScraperRuntime } from "../appRuntimeContracts.js";
import { createProtectedResourceRepository } from "../../features/protected-resources/protectedResourceRepository.js";

export type ActiveGatewayFeatureRuntimes = {
  readonly antiRaidRuntime: AntiRaidRuntime;
  readonly webhookGuardRuntime: WebhookGuardRuntime<unknown>;
  readonly eventModules: readonly GatewayEventModule[];
};

export type GatewayFeatureRuntimes = Partial<ActiveGatewayFeatureRuntimes>;

type GatewayFeatureInput = {
  readonly mongo: GatewayMongoContext;
  readonly client: RuntimeServices["client"];
  readonly metrics: BotMetrics;
  readonly recorders: MetricRecorders;
  readonly scrapers: ScraperRuntime;
  readonly crypto: { randomBytes(size: number): Buffer };
  readonly onThreatDetails: Parameters<typeof createReputationEngine>[0]["onDetails"];
  readonly onThreatFailure: Parameters<typeof createReputationEngine>[0]["onFailure"];
};

function markGatewayFeaturesInactive(recorders: ThreatSurfaceMetricRecorder): void {
  recorders.reset();
}

export function createGatewayFeatureRuntimes(input: GatewayFeatureInput): ActiveGatewayFeatureRuntimes {
  const { mongo, client, recorders, scrapers, crypto } = input;
  const { logger, env, adminAlert } = mongo;

  const reputationScan = createReputationEngine({
    env,
    httpReq: scrapers.httpReq,
    logger,
    onDetails: input.onThreatDetails,
    onFailure: input.onThreatFailure
  }) ?? undefined;
  recorders.threatSurface.reputationConfigured(Boolean(reputationScan));

  const yaraRuleset = loadYaraRuleset(env.YARA_RULES_PATH, logger);
  recorders.threatSurface.yaraRulesetObserved(yaraRuleset);

  const newAccountAlertModel = mongo.NewAccountAlertDeliveryModel;
  const newAccountDelivery = createNewAccountAlertDelivery(newAccountAlertModel, () => crypto.randomBytes(16).toString("hex"));

  const securityRuntime = createSecurityRuntime({
    getGuildSettings: mongo.getGuildSettings,
    client,
    GuildModel: mongo.GuildModel,
    GuildAuditLogModel: mongo.GuildAuditLogModel,
    httpReq: scrapers.httpReq,
    reputationScan,
    claimNewAccountAlert: newAccountDelivery.claim,
    PermissionRequestModel: mongo.PermissionRequestModel,
    isRaidConfirmed: guildId => raidConfirmedCheck(guildId),
    sanctionContext: async guildId => adaptDelegationSanctionContext(
      cachedGuild(client, guildId)
    ),
    logger,
    metrics: recorders.security
  });

  const protectedResources = createProtectedResourceRepository(mongo.ProtectedResourceModel);

  const raidState: { check?: (guildId: string) => Promise<boolean> } = {};
  const raidConfirmedCheck = async (guildId: string): Promise<boolean> =>
    raidState.check ? raidState.check(guildId) : false;

  const permissionRequestModel = mongo.PermissionRequestModel;
  const readGuildSettings = mongo.getGuildSettings;
  const { antiRaidRuntime, rememberRecreated } = createAntiRaidGatewayRuntime({ mongo, client, protectedResources });


  const publisherFor = (channelField: "adAlertChannelId" | "permissionRequestChannelId") =>
    createProtectionAlertPublisher({
      readChannelId: async guildId => (await readGuildSettings(guildId))?.[channelField],
      fetchChannel: async channelId => client.channels?.fetch?.(channelId),
      reportUndelivered: (guildId, body, subject) =>
        adminAlert("security:protection-channel", "Alerta unei protectii nu a ajuns in canalul ei", body, guildId, subject),
      logger
    });

  const adRequestModel = mongo.AdRequestModel;
  const adAttemptModel = mongo.AdAttemptModel;
  const adProtectionRuntime = createAdProtectionRuntime({
    AdRequestModel: adRequestModel,
    AdAttemptModel: adAttemptModel,
    fetchAttachmentBytes: createAttachmentBytesReader(),
    readGuildSettings: guildId => readGuildSettings(guildId),
    readOwnerId: guildId => identifierAt(cachedGuild(client, guildId), "ownerId"),
    isRaidConfirmed: guildId => antiRaidRuntime.isRaidConfirmed(guildId),
    issueWarn: createAutomaticWarning({
      GuildModel: mongo.GuildModel,
      ModerationCaseModel: mongo.ModerationCaseModel,
      readGuild: guildId => cachedGuild(client, guildId),
      readUsers: () => fieldAt(client, "users"),
      botUserId: () => client.user?.id ?? "",
      logger
    }),
    publish: publisherFor("adAlertChannelId"),
    logger
  });

  raidState.check = guildId => antiRaidRuntime.isRaidConfirmed(guildId);

  const moderationGuardGate = createModerationGuardGate({
    PermissionRequestModel: permissionRequestModel,
    readGuildSettings: guildId => readGuildSettings(guildId),
    isRaidConfirmed: guildId => antiRaidRuntime.isRaidConfirmed(guildId)
  });

  const signalStructureChange: ServerStructureGuardDeps["signalAntiRaid"] = (guildId, resourceId, change) => {
    const rawGuild = change.actorId ? cachedGuild(client, guildId) : null;
    const member = change.actorId ? callMethod(fieldAt(rawGuild, "members", "cache"), "get", change.actorId) : null;
    const isBot = fieldAt(member, "user", "bot") === true;
    return antiRaidRuntime.observeStructureChange(
      guildId,
      resourceId,
      change.actorId ? { id: change.actorId, bot: isBot } : null,
      { surface: change.surface, action: change.action, approvalChecked: change.approvalChecked }
    );
  };

  const protectedResourceRuntime = createProtectedResourceRuntime({
    ProtectedResourceModel: mongo.ProtectedResourceModel,
    guard: {
      readSituation: guildId => moderationGuardGate.readSituation(guildId),
      consumeResourceApproval: (guildId, requesterId, resourceId, actions) =>
        createPermissionRequestRepository(permissionRequestModel)
          .consumeAll(
            guildId,
            "protected-resource-change",
            requesterId,
            actions.map(action => ({ target: resourceId, action }))
          )
    },
    publish: publisherFor("permissionRequestChannelId"),
    signalAntiRaid: (guildId, resourceId, change) =>
      signalStructureChange(guildId, resourceId, { ...change, action: "delete", approvalChecked: true }),
    rememberRecreated,
    logger
  });

  const publishToRequestChannel = publisherFor("permissionRequestChannelId");

  const auditLogModel = mongo.GuildAuditLogModel;
  const webhookGuardCore = createWebhookGuardRuntime({
    WebhookSnapshotModel: mongo.WebhookSnapshotModel,
    gate: {
      readSituation: guildId => moderationGuardGate.readSituation(guildId),
      consumeApproval: async (guildId, actorId, channelId, action, webhookId) => {
        const requests = createPermissionRequestRepository(permissionRequestModel);
        const onWebhook = action === "create"
          ? null
          : await requests.consume(guildId, "webhook", actorId, { target: webhookId, action });
        return onWebhook ?? requests.consume(guildId, "webhook", actorId, { target: channelId, action });
      }
    },
    publish: publishToRequestChannel,
    recordAudit: async (guildId, entry) => {
      await recordServerAuditEntry(auditLogModel, guildId, entry);
    },
    rememberRecreated,
    reportRaidActor: (guildId, actorId, surface) => antiRaidRuntime.escalateActor(guildId, actorId, surface),
    reportRaidWebhook: (guildId, webhookId) => antiRaidRuntime.observeRaidWebhook(guildId, webhookId),
    logger
  });

  const webhookGuardRuntime: WebhookGuardRuntime<unknown> | undefined = {
    handleWebhookUpdate: async (channel: unknown) => {
      const adapted = adaptWebhookGuardChannel(channel);
      if (!adapted) return;
      await webhookGuardCore.handleWebhookUpdate(adapted);
    },
    handleChannelCreate: async (channel: unknown) => {
      const guildId = identifierAt(fieldAt(channel, "guild"), "id");
      const channelId = identifierAt(channel, "id");
      if (!guildId || !channelId || !hasMethod(channel, "fetchWebhooks")) return;
      await webhookGuardCore.handleChannelCreate(guildId, channelId);
    },
    captureBaseline: async guildId => {
      const guild = cachedGuild(client, guildId);
      return guild ? webhookGuardCore.captureGuildBaseline(guildId, await readGuildWebhookBaseline(guild)) : false;
    }
  };

  const massModerationCore = createMassModerationRuntime({
    MassModerationModel: mongo.MassModerationModel,
    gate: {
      readSituation: guildId => moderationGuardGate.readSituation(guildId),
      consumeApprovals: (guildId, actorId, slices) =>
        createPermissionRequestRepository(permissionRequestModel).consumeAll(
          guildId,
          "moderation-mass",
          actorId,
          slices.map(slice => ({ target: actorId, action: slice.action, amount: slice.amount }))
        )
    },
    publish: publishToRequestChannel,
    recordAudit: async (guildId, entry) => {
      await recordServerAuditEntry(auditLogModel, guildId, entry);
    },
    logger
  });

  const structureGuardCore = createServerStructureGuardRuntime({
    gate: {
      readSituation: guildId => moderationGuardGate.readSituation(guildId),
      consumeApproval: async (guildId, actorId, resourceId, action, resourceKind) => {
        const requests = createPermissionRequestRepository(permissionRequestModel);
        const exact = await requests.consume(guildId, "server-structure", actorId, { target: resourceId, action });
        return exact ?? requests
          .consume(guildId, "server-structure", actorId, { target: batchTarget(resourceKind), action, resourceKind });
      }
    },
    publish: publishToRequestChannel,
    recordAudit: async (guildId, entry) => {
      await recordServerAuditEntry(auditLogModel, guildId, entry);
    },
    signalAntiRaid: signalStructureChange,
    isProtectedResource: async (guildId, resourceId) => await protectedResources.read(guildId, resourceId) !== null,
    rememberRecreated,
    logger
  });

  const serverStructureGuardRuntime: ServerStructureGuardRuntime | undefined = structureGuardCore;

  const moderationGuardAlert = createModerationGuardAlerts({
    notices: createRepeatedAlertNotices(() => Date.now(), env.ADMIN_ALERT_COOLDOWN_MS),
    readSettings: guildId => readGuildSettings(guildId),
    publish: publishToRequestChannel,
    adminAlert
  });
  const permissionDelegationRuntime = createPermissionDelegationRuntime({
    GuildModel: mongo.GuildModel,
    GuildAuditLogModel: mongo.GuildAuditLogModel,
    adminAlert: moderationGuardAlert,
    metrics: recorders.permissionDelegation,
    guard: moderationGuardGate,
    sanctionContext: async guildId => adaptDelegationSanctionContext(
      cachedGuild(client, guildId)
    ),
    reportRaidActor: (guildId, actorId, surface) => antiRaidRuntime.escalateActor(guildId, actorId, surface)
  });

  const observationModel = mongo.GuildModel;
  const serverEventLogRuntime = createServerEventLogRuntime({
    GuildAuditLogModel: mongo.GuildAuditLogModel,
    logger,
    observeBotAction: (guildId, actorId, auditEntryId, kind, at) => observeConfirmedBotAction(observationModel, moderationGuardAlert, guildId, actorId, auditEntryId, kind, at),
    observeMassModeration: async input => {
      const adapted = adaptMassModerationGuild(input.guild);
      if (!adapted) return undefined;
      return massModerationCore.handleModerationAction(adapted, input.actorId, {
        auditId: input.auditId,
        targetId: input.targetId,
        action: input.action,
        reason: input.reason
      });
    }
  });

  const auditEntryClaim = createAuditEntryClaim(mongo.AuditEntryClaimModel);

  const returningMemberTimeoutRuntime = createReturningMemberTimeoutRuntime({ ModerationCaseModel: mongo.ModerationCaseModel, logger, adminAlert });

  return {
    antiRaidRuntime,
    webhookGuardRuntime,
    eventModules: [
      securityEvents(securityRuntime),
      permissionDelegationEvents(permissionDelegationRuntime),
      webhookGuardEvents(webhookGuardRuntime),
      adProtectionEvents(adProtectionRuntime),
      antiRaidEvents(antiRaidRuntime, serverStructureGuardRuntime),
      protectedResourceEvents(protectedResourceRuntime, auditEntryClaim),
      returningMemberTimeoutEvents(returningMemberTimeoutRuntime),
      serverEventLogEvents(serverEventLogRuntime)
    ]
  };
}

export async function reconcileNewAccountAlertsOnBoot(mongo: GatewayMongoContext): Promise<void> {
  try {
    const closed = await reconcileStuckNewAccountSends(mongo.NewAccountAlertDeliveryModel);
    if (closed > 0) {
      mongo.logger("WARN", "NEW_ACCOUNT_ALERT", "Alerte de cont nou ramase in starea de trimitere au fost inchise la pornire ca sent-unconfirmed; NU au fost retrimise", { closed });
    }
  } catch (err) {
    mongo.logger("WARN", "NEW_ACCOUNT_ALERT", "Reconcilierea alertelor de cont nou la pornire a esuat", err);
  }
}

export function createInactiveGatewayFeatureRuntimes(recorders: ThreatSurfaceMetricRecorder): GatewayFeatureRuntimes {
  markGatewayFeaturesInactive(recorders);
  return {};
}
