import { tr } from "../../../shared/language/botLanguage.js";
import type { SecurityGatewayRuntime } from "../lifecycleContracts.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function securityEvents(runtime: SecurityGatewayRuntime): GatewayEventModule {
  return {
    name: "security",
    register({ guildEvents, messages, logger, adminAlert, security, errorMessage, errorDetail, track }) {
      const guard = (label: string, event: string, guildId: string, work: Promise<void>): void => {
        track(label, work).catch(err => {
          security.runtimeErrored();
          logger("ERROR", "SECURITY_RUNTIME", `${event} a esuat`, errorDetail(err));
          adminAlert(`security:${event}`, () => tr`Protectia ${event} a esuat`, errorMessage(err), guildId).catch(() => null);
        });
      };
      guildEvents.on("guildMemberAdd", ({ guildId, member }) => guard("handleGuildMemberAdd", "guild-member-add", guildId, runtime.handleGuildMemberAdd(member)));
      messages.subscribe((message, change) => {
        const [label, event] = change === "created" ? ["handleMessageCreate", "message-create"] : ["handleMessageEdit", "message-update"];
        guard(label, event, message.guildId, runtime.handleMessage(message));
      });
      guildEvents.on("channelDelete", ({ guildId, resource }) => guard("handleChannelDelete", "channel-delete", guildId, runtime.handleChannelDelete(resource)));
    }
  };
}
