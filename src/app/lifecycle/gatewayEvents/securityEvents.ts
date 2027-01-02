import { tr } from "../../../shared/language/botLanguage.js";
import type { SecurityGatewayRuntime } from "../lifecycleContracts.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";
import { createProtectionGuard } from "../protectionGuard.js";

export function securityEvents(runtime: SecurityGatewayRuntime): GatewayEventModule {
  return {
    name: "security",
    register(context) {
      const { guildEvents, messages } = context;
      const guarded = createProtectionGuard("SECURITY_RUNTIME", context);
      const guard = (label: string, event: "guild-member-add" | "message-create" | "message-update" | "channel-delete", guildId: string, run: () => Promise<void>): void =>
        guarded({ label, event, guildId, alert: { kind: `security:${event}`, title: () => tr`Protectia ${event} a esuat` } }, run);
      guildEvents.on("guildMemberAdd", ({ guildId, member }) => guard("handleGuildMemberAdd", "guild-member-add", guildId, () => runtime.handleGuildMemberAdd(member)));
      messages.subscribe((message, change) => {
        const handle = () => runtime.handleMessage(message);
        if (change === "created") guard("handleMessageCreate", "message-create", message.guildId, handle);
        else guard("handleMessageEdit", "message-update", message.guildId, handle);
      });
      guildEvents.on("channelDelete", ({ guildId, resource }) => guard("handleChannelDelete", "channel-delete", guildId, () => runtime.handleChannelDelete(resource)));
    }
  };
}
