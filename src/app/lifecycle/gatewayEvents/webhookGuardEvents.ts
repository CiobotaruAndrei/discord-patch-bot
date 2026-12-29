import type { WebhookGuardRuntime } from "../../../features/webhook-guard/webhookGuardRuntime.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function webhookGuardEvents(runtime: WebhookGuardRuntime<unknown>): GatewayEventModule {
  return {
    name: "webhook-guard",
    register({ guildEvents, logger, adminAlert, security, errorMessage, errorDetail, track }) {
      const guard = (guildId: string, work: Promise<void>): void => {
        track("webhookGuard", work).catch(err => {
          security.runtimeErrored();
          logger("ERROR", "WEBHOOK_GUARD", "protectia webhook-urilor a esuat", errorDetail(err));
          adminAlert("security:webhook-guard", "Protectia webhook-urilor a esuat", errorMessage(err), guildId).catch(() => null);
        });
      };
      guildEvents.on("webhooksUpdate", ({ guildId, resource }) => guard(guildId, runtime.handleWebhookUpdate(resource)));
      guildEvents.on("channelCreate", ({ guildId, resource }) => guard(guildId, runtime.handleChannelCreate(resource)));
    }
  };
}
