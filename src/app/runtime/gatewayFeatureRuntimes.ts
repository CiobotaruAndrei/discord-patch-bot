import { sendInPages } from "../../features/command-presentation/textPagination.js";
import { createSecurityRuntime } from "../../features/command-security/securityRuntime.js";
import { createReputationEngine } from "../../features/command-security/threat-inspection/reputationEngine.js";
import { createPermissionDelegationRuntime } from "../../features/command-security/permissions-and-delegation/permissionDelegationRuntime.js";
import { createModerationGuardGate } from "../../features/command-security/permissions-and-delegation/moderationGuardGate.js";
import { createProtectedResourceRuntime } from "../../features/command-security/guards/protectedResourceRuntime.js";
import { createWebhookGuardRuntime } from "../../features/command-security/guards/webhookGuardRuntime.js";
import type { WebhookGuardRuntime } from "../../features/command-security/guards/webhookGuardRuntime.js";
import { adaptWebhookGuardChannel, readGuildWebhookBaseline } from "./webhookGuardChannelAdapter.js";
import { createMassModerationRuntime } from "../../features/command-security/guards/massModerationRuntime.js";
import { adaptMassModerationGuild } from "./massModerationGuildAdapter.js";
import { createAttachmentBytesReader } from "../../infra/http/attachmentBytes.js";
import { adaptDelegationSanctionContext } from "./sanctionActorAdapter.js";
import { createServerStructureGuardRuntime } from "../../features/command-security/guards/serverStructureGuardRuntime.js";
import { createAuditEntryClaim } from "../../features/command-security/bot-and-account-security/auditEntryClaim.js";
import type { AuditEntryClaim } from "../../features/command-security/bot-and-account-security/auditEntryClaim.js";
import type { ServerStructureGuardDeps, ServerStructureGuardRuntime } from "../../features/command-security/guards/serverStructureGuardRuntime.js";
import { cachedGuild, fieldAt, identifierAt } from "../../shared/discordGuildReading.js";
import { asyncMethodOf, callMethod } from "../../shared/objectMethods.js";
import { recordOf } from "../../shared/unknownValues.js";
import { createAntiRaidRuntime } from "../../features/command-security/anti-raid/antiRaidRuntime.js";
import { createAdProtectionRuntime } from "../../features/command-security/guards/adProtectionRuntime.js";
import type { AdProtectionRuntime } from "../../features/command-security/guards/adProtectionRuntime.js";
import { addWarning } from "../../features/moderation/warningRepository.js";
import type { AntiRaidRuntime } from "../../features/command-security/anti-raid/antiRaidRuntime.js";
import { adaptRaidGuild, findRaidStructureActor } from "./antiRaidGuildAdapter.js";
import { createRaidRecoveryRuntime } from "../../features/command-security/anti-raid/raidRecoveryRuntime.js";
import { createRaidIncidentRepository } from "../../features/command-security/anti-raid/antiRaidIncidentRepository.js";
import { adaptRecoveryGuild } from "./raidRecoveryGuildAdapter.js";
import type { ProtectedResourceRuntime } from "../../features/command-security/guards/protectedResourceRuntime.js";
import { createPermissionRequestRepository } from "../../features/command-security/permissions-and-delegation/permissionRequestRepository.js";
import { batchTarget } from "../../features/command-security/permissions-and-delegation/permissionRequestTypes.js";
import { createServerEventLogRuntime } from "../../features/command-security/bot-and-account-security/serverEventLogRuntime.js";
import { observeConfirmedBotAction } from "../../features/command-security/bot-and-account-security/botObservationRepository.js";
import { recordServerAuditEntry } from "../../features/admin-records/auditLogRepository.js";
import { createNewAccountAlertDelivery, reconcileStuckNewAccountSends } from "../../features/command-security/bot-and-account-security/newAccountAlertDedup.js";
import { loadYaraRuleset } from "../../features/command-security/threat-inspection/yaraRuleset.js";

import type { BotMetrics } from "../health/metricsTypes.js";
import type { MetricRecorders, ThreatSurfaceMetricRecorder } from "../../shared/metricRecorderPorts.js";
import type {
  PermissionDelegationGatewayRuntime,
  SecurityGatewayRuntime,
  ServerEventLogGatewayRuntime
} from "../lifecycle/lifecycleContracts.js";
import type { GatewayMongoContext, RuntimeServices, ScraperRuntime } from "../appRuntimeContracts.js";
import { SECURITY_FIELDS } from "../../shared/guildSecurityFields.js";
import { createProtectedResourceRepository } from "../../features/command-security/guards/protectedResourceRepository.js";

export type ActiveGatewayFeatureRuntimes = {
  readonly securityRuntime: SecurityGatewayRuntime;
  readonly permissionDelegationRuntime: PermissionDelegationGatewayRuntime;
  readonly serverEventLogRuntime: ServerEventLogGatewayRuntime;
  readonly protectedResourceRuntime: ProtectedResourceRuntime;
  readonly antiRaidRuntime: AntiRaidRuntime;
  readonly adProtectionRuntime: AdProtectionRuntime;
  readonly webhookGuardRuntime: WebhookGuardRuntime<unknown>;
  readonly serverStructureGuardRuntime: ServerStructureGuardRuntime;
  readonly auditEntryClaim: AuditEntryClaim;
};

export type GatewayFeatureRuntimes = Partial<ActiveGatewayFeatureRuntimes>;

export type GatewayFeatureInput = {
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

  const raidIncidentModel = mongo.RaidIncidentModel;
  const raidRecovery = createRaidRecoveryRuntime({
    RaidSnapshotModel: mongo.RaidSnapshotModel,
    readIncidentScope: async incidentId => {
      const incident = await createRaidIncidentRepository(raidIncidentModel).read(incidentId);
      return {
        createdChannelIds: incident?.raidCreatedChannelIds ?? [],
        createdRoleIds: incident?.raidCreatedRoleIds ?? []
      };
    },
    onResourceRecreated: async (guildId, previousResourceId, nextResourceId) => {
      const record = await protectedResources.read(guildId, previousResourceId).catch(() => null);
      if (!record?.deletedDuringRaidAt) return undefined;
      return protectedResources.rebind(guildId, previousResourceId, nextResourceId);
    },
    logger
  });

  const applyProtection = async (guildId: string, field: string, enabled: boolean): Promise<boolean> => {
    const securityField = SECURITY_FIELDS.some(entry => entry === field);
    const target = securityField ? mongo.GuildSecurityModel : mongo.GuildModel;
    const result = await target
      .updateOne({ _id: guildId }, { $set: { [field]: enabled } }, { upsert: true })
      .catch(() => null);
    return result !== null;
  };

  const raidState: { check?: (guildId: string) => Promise<boolean> } = {};
  const raidConfirmedCheck = async (guildId: string): Promise<boolean> =>
    raidState.check ? raidState.check(guildId) : false;

  const permissionRequestModel = mongo.PermissionRequestModel;
  const readGuildSettings = mongo.getGuildSettings;
  const antiRaidRuntime = createAntiRaidRuntime({
    RaidIncidentModel: mongo.RaidIncidentModel,
    readGuildSettings: guildId => readGuildSettings(guildId),
    isGuildOwner: async (guildId, actorId) => recordOf(cachedGuild(client, guildId)).ownerId === actorId,
    consumeStructureApproval: async (guildId, actorId, resourceId, action) => {
      const approval = await createPermissionRequestRepository(permissionRequestModel)
        .consume(guildId, "server-structure", actorId, { target: resourceId, action })
        .catch(() => null);
      return approval !== null;
    },
    resolveGuild: async guildId => {
      const guild = cachedGuild(client, guildId);
      if (!guild) return null;
      const port = adaptRaidGuild(guild, guildId, readGuildSettings, logger);
      const recovery = adaptRecoveryGuild(guild, readGuildSettings, applyProtection, body => port.publish(body));
      if (!recovery) return port;
      return {
        ...port,
        captureStructureSnapshot: (incidentId, incidentStartedAt) =>
          raidRecovery.captureBeforeContainment(recovery, incidentId, incidentStartedAt),
        freezeStructureBaseline: () => raidRecovery.freezeBaseline(guildId),
        releaseStructureBaseline: async () => {
          await raidRecovery.releaseBaseline(guildId);
          return raidRecovery.refreshBaseline(recovery);
        },
        refreshStructureBaseline: () => raidRecovery.refreshBaseline(recovery),
        restoreStructure: async incidentId => {
          const outcome = await raidRecovery.restore(recovery, incidentId);
          if (outcome.kind === "nothing-to-restore") return { complete: true, blocked: 0 };
          if (outcome.kind === "unavailable") return { complete: false, blocked: 0 };
          if (outcome.kind === "no-snapshot") return { complete: false, blocked: 1 };
          return {
            complete: outcome.complete,
            blocked: outcome.operations.filter(entry => entry.status === "owner-intervention-required").length
          };
        }
      };
    },
    findStructureActor: async (guildId, resourceId) => {
      const guild = cachedGuild(client, guildId);
      return guild ? findRaidStructureActor(guild, resourceId) : null;
    },
    logger
  });


async function applyWarnBan(
  guildId: string,
  userId: string,
  limit: number,
  count: number
): Promise<"applied" | "failed" | "not-reached"> {
  if (limit <= 0 || count < limit) return "not-reached";
  const fetchMember = asyncMethodOf(recordOf(cachedGuild(client, guildId)).members, "fetch");
  const member = await fetchMember?.(userId).catch(() => null);
  const ban = asyncMethodOf(member, "ban");
  if (!ban || recordOf(member).bannable === false) return "failed";
  return ban({ reason: `Limita de warn-uri atinsa (${limit})` }).then(() => "applied" as const).catch(() => "failed" as const);
}

  const publisherFor = (channelField: "adAlertChannelId" | "permissionRequestChannelId") =>
    async (guildId: string, body: string): Promise<unknown> => {
      const settings = await readGuildSettings(guildId).catch(() => null);
      const channelId = settings?.[channelField];
      if (!channelId) return undefined;
      const channel = await Promise.resolve(client.channels?.fetch?.(channelId)).catch(() => null);
      const send = asyncMethodOf(channel, "send");
      return send ? sendInPages(send, { content: body }) : undefined;
    };

  const adRequestModel = mongo.AdRequestModel;
  const adAttemptModel = mongo.AdAttemptModel;
  const moderationGuildModel = mongo.GuildModel;
  const adProtectionRuntime = createAdProtectionRuntime({
    AdRequestModel: adRequestModel,
    AdAttemptModel: adAttemptModel,
    fetchAttachmentBytes: createAttachmentBytesReader(),
    readGuildSettings: guildId => readGuildSettings(guildId),
    readOwnerId: guildId => identifierAt(cachedGuild(client, guildId), "ownerId"),
    isRaidConfirmed: guildId => antiRaidRuntime.isRaidConfirmed(guildId),
    issueWarn: async (guildId, userId, username, reason) => {
      const result = await addWarning(moderationGuildModel, guildId, {
        warningId: `ad-${Date.now().toString(36)}`,
        userId,
        username: `${username} (${reason})`,
        moderatorId: client.user?.id ?? "",
        warnedAt: new Date()
      }).catch(() => null);
      if (!result) return null;
      return { ...result, autoBan: await applyWarnBan(guildId, userId, result.limit, result.count) };
    },
    publish: publisherFor("adAlertChannelId"),
    logger
  });

  raidState.check = guildId => antiRaidRuntime.isRaidConfirmed(guildId);

  const moderationGuardGate = createModerationGuardGate({
    PermissionRequestModel: permissionRequestModel,
    readGuildSettings: guildId => readGuildSettings(guildId),
    isRaidConfirmed: guildId => antiRaidRuntime.isRaidConfirmed(guildId)
  });

  const rememberRecreated = raidRecovery.rememberRecreated;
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

  const permissionDelegationRuntime = createPermissionDelegationRuntime({
    GuildModel: mongo.GuildModel,
    GuildAuditLogModel: mongo.GuildAuditLogModel,
    adminAlert,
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
    observeBotAction: (guildId, actorId, auditEntryId, kind, at) => observeConfirmedBotAction(observationModel, adminAlert, guildId, actorId, auditEntryId, kind, at),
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

  return {
    securityRuntime, permissionDelegationRuntime, serverEventLogRuntime, protectedResourceRuntime,
    antiRaidRuntime, adProtectionRuntime, webhookGuardRuntime, serverStructureGuardRuntime, auditEntryClaim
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
