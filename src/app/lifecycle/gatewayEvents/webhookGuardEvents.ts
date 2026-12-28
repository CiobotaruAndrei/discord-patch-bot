import type { WebhookGuardRuntime } from "../../../features/command-security/guards/webhookGuardRuntime.js";
import type { LifecycleDiscordDeletedChannel } from "../lifecycleContracts.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function webhookGuardEvents(runtime: WebhookGuardRuntime<unknown>): GatewayEventModule {
  return {
    name: "webhook-guard",
    register({ client, logger, adminAlert, security, errorMessage, errorDetail, track }) {
      const guard = (channel: LifecycleDiscordDeletedChannel, work: Promise<void>): void => {
        track("webhookGuard", work).catch(err => {
          security.runtimeErrored();
          logger("ERROR", "WEBHOOK_GUARD", "protectia webhook-urilor a esuat", errorDetail(err));
          adminAlert("security:webhook-guard", "Protectia webhook-urilor a esuat", errorMessage(err), channel.guild?.id).catch(() => null);
        });
      };
      client.on("webhookUpdate", channel => guard(channel, runtime.handleWebhookUpdate(channel)));
      client.on("channelCreate", channel => guard(channel, runtime.handleChannelCreate(channel)));
    }
  };
}
