import type { AntiRaidRuntime } from "../../features/anti-raid/antiRaidRuntime.js";
import { reconcileStuckNewAccountSends } from "../../features/account-security/newAccountAlertDedup.js";
import type { WebhookGuardRuntime } from "../../features/webhook-guard/webhookGuardRuntime.js";
import type { ThreatSurfaceMetricRecorder } from "../../shared/metricRecorderPorts.js";
import type { GatewayMongoContext } from "../appRuntimeContracts.js";
import type { GatewayEventModule } from "../lifecycle/gatewayEvents/gatewayEventModule.js";
import { webhookGuardEvents } from "../lifecycle/gatewayEvents/webhookGuardEvents.js";
import { startAdProtection } from "./protections/adProtection.js";
import { startAntiRaidAndStructureGuard } from "./protections/antiRaidAndStructureGuard.js";
import { startMessageAndAccountSecurity } from "./protections/messageAndAccountSecurity.js";
import { startPermissionDelegation } from "./protections/permissionDelegation.js";
import { startProtectedResources } from "./protections/protectedResources.js";
import { createProtectionContext, type ProtectionInput } from "./protections/protectionContext.js";
import { startReturningMemberTimeout } from "./protections/returningMemberTimeout.js";
import { startServerEventLogAndMassModeration } from "./protections/serverEventLogAndMassModeration.js";
import { createWebhookGuard } from "./protections/webhookGuard.js";

export type ActiveGatewayFeatureRuntimes = {
  readonly antiRaidRuntime: AntiRaidRuntime;
  readonly webhookGuardRuntime: WebhookGuardRuntime<unknown>;
  readonly eventModules: readonly GatewayEventModule[];
};

export type GatewayFeatureRuntimes = Partial<ActiveGatewayFeatureRuntimes>;

export function createGatewayFeatureRuntimes(input: ProtectionInput): ActiveGatewayFeatureRuntimes {
  const context = createProtectionContext(input);
  const webhookGuardRuntime = createWebhookGuard(context);
  return {
    antiRaidRuntime: context.antiRaidRuntime,
    webhookGuardRuntime,
    eventModules: [
      startMessageAndAccountSecurity(context),
      startPermissionDelegation(context),
      webhookGuardEvents(webhookGuardRuntime),
      startAdProtection(context),
      startAntiRaidAndStructureGuard(context),
      startProtectedResources(context),
      startReturningMemberTimeout(context),
      startServerEventLogAndMassModeration(context)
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
  recorders.reset();
  return {};
}
