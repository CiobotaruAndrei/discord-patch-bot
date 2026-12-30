import { createNewAccountAlertDelivery } from "../../../features/account-security/newAccountAlertDedup.js";
import { createReputationEngine } from "../../../features/threat-inspection/reputationEngine.js";
import { loadYaraRuleset } from "../../../features/threat-inspection/yaraRuleset.js";
import type { GatewayEventModule } from "../../lifecycle/gatewayEvents/gatewayEventModule.js";
import { securityEvents } from "../../lifecycle/gatewayEvents/securityEvents.js";
import { createSecurityRuntime } from "../securityRuntime.js";
import type { ProtectionContext } from "./protectionContext.js";

export function startMessageAndAccountSecurity(context: ProtectionContext): GatewayEventModule {
  const { mongo, client, recorders, scrapers, crypto, antiRaidRuntime } = context;
  const { logger, env } = mongo;

  const reputationScan = createReputationEngine({
    env,
    httpReq: scrapers.httpReq,
    logger,
    onDetails: context.onThreatDetails,
    onFailure: context.onThreatFailure
  }) ?? undefined;
  recorders.threatSurface.reputationConfigured(Boolean(reputationScan));
  recorders.threatSurface.yaraRulesetObserved(loadYaraRuleset(env.YARA_RULES_PATH, logger));

  const newAccountDelivery = createNewAccountAlertDelivery(
    mongo.NewAccountAlertDeliveryModel,
    () => crypto.randomBytes(16).toString("hex")
  );

  return securityEvents(createSecurityRuntime({
    retrySanctionLater: context.unfinishedSanctions.remember,
    getGuildSettings: mongo.getGuildSettings,
    client,
    GuildModel: mongo.GuildModel,
    GuildAuditLogModel: mongo.GuildAuditLogModel,
    inspectContent: context.inspectContent,
    httpReq: scrapers.httpReq,
    reputationScan,
    claimNewAccountAlert: newAccountDelivery.claim,
    PermissionRequestModel: mongo.PermissionRequestModel,
    isRaidConfirmed: antiRaidRuntime.isRaidConfirmed,
    sanctionContext: context.sanctionContext,
    logger,
    metrics: recorders.security
  }));
}
