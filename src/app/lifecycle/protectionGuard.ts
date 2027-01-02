import type { AdminAlertKind } from "../../shared/adminAlertKinds.js";
import { createFailureLog } from "../../shared/failureLog.js";
import type { TextPerLanguage } from "../../shared/language/botLanguage.js";
import type { GatewayEventContext } from "./gatewayEvents/gatewayEventModule.js";

interface GuardedReview {
  label: string;
  event: string;
  guildId: string;
  alert: { kind: AdminAlertKind; title: TextPerLanguage };
}

export function createProtectionGuard(
  scope: string,
  { track, security, logger, adminAlert, errorMessage, errorDetail }: GatewayEventContext
): (review: GuardedReview, run: () => Promise<unknown>) => void {
  const failures = createFailureLog(logger, scope);
  return ({ label, event, guildId, alert }, run) => {
    const review = async (): Promise<void> => { await run(); };
    track(label, review()).catch(error => {
      security.runtimeErrored();
      logger("ERROR", scope, `Protectia la ${event} a esuat`, errorDetail(error));
      adminAlert(alert.kind, alert.title, errorMessage(error), guildId).catch(failures.instead("adminAlert", null, guildId));
    });
  };
}
