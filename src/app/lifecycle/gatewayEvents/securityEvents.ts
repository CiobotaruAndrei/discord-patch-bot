import { tr } from "../../../shared/language/botLanguage.js";
import type { SecurityGatewayRuntime } from "../lifecycleContracts.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";
import { createProtectionGuard } from "../protectionGuard.js";

type SecurityEvent = "guild-member-add" | "message-create" | "message-update" | "channel-delete";

const FAILURE_TITLES: Record<SecurityEvent, () => string> = {
  "guild-member-add": () => tr`Verificarea unui membru nou a esuat`,
  "message-create": () => tr`Verificarea unui mesaj a esuat`,
  "message-update": () => tr`Verificarea unui mesaj editat a esuat`,
  "channel-delete": () => tr`Verificarea unui canal sters a esuat`
};

export function securityEvents(runtime: SecurityGatewayRuntime): GatewayEventModule {
  return {
    name: "security",
    register(context) {
      const { guildEvents, messages } = context;
      const guarded = createProtectionGuard("SECURITY_RUNTIME", context);
      const guard = (label: string, event: SecurityEvent, guildId: string, run: () => Promise<void>): void =>
        guarded({ label, event, guildId, alert: { kind: `security:${event}`, title: FAILURE_TITLES[event] } }, run);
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
