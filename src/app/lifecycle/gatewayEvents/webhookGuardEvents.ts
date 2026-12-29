import { tr } from "../../../shared/language/botLanguage.js";
import type { WebhookGuardRuntime } from "../../../features/webhook-guard/webhookGuardRuntime.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";
import { createProtectionGuard } from "../protectionGuard.js";

export function webhookGuardEvents(runtime: WebhookGuardRuntime<unknown>): GatewayEventModule {
  return {
    name: "webhook-guard",
    register(context) {
      const { guildEvents } = context;
      const guarded = createProtectionGuard("WEBHOOK_GUARD", context);
      const guard = (event: string, guildId: string, run: () => Promise<void>): void =>
        guarded({ label: "webhookGuard", event, guildId, alert: { kind: "security:webhook-guard", title: () => tr`Protectia webhook-urilor a esuat` } }, run);
      guildEvents.on("webhooksUpdate", ({ guildId, resource }) => guard("webhooksUpdate", guildId, () => runtime.handleWebhookUpdate(resource)));
      guildEvents.on("channelCreate", ({ guildId, resource }) => guard("channelCreate", guildId, () => runtime.handleChannelCreate(resource)));
    }
  };
}
