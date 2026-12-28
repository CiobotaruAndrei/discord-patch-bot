import { tr } from "../../../shared/language/botLanguage.js";
import type { SecurityGatewayRuntime } from "../lifecycleContracts.js";
import { memberEditedContent, type GatewayEventModule } from "./gatewayEventModule.js";

export function securityEvents(runtime: SecurityGatewayRuntime): GatewayEventModule {
  return {
    name: "security",
    register({ client, logger, adminAlert, security, errorMessage, errorDetail, track }) {
      const guard = (label: string, event: string, guildId: string | undefined, work: Promise<void>): void => {
        track(label, work).catch(err => {
          security.runtimeErrored();
          logger("ERROR", "SECURITY_RUNTIME", `${event} a esuat`, errorDetail(err));
          adminAlert(`security:${event}`, () => tr`Protectia ${event} a esuat`, errorMessage(err), guildId).catch(() => null);
        });
      };
      client.on("guildMemberAdd", member => guard("handleGuildMemberAdd", "guild-member-add", member.guild?.id, runtime.handleGuildMemberAdd(member)));
      client.on("messageCreate", message => {
        if (client.user?.id && message.author?.id === client.user.id) return;
        guard("handleMessageCreate", "message-create", message.guild?.id, runtime.handleMessageCreate(message));
      });
      client.on("messageUpdate", (previous, next) => {
        if (next && memberEditedContent(previous, next)) guard("handleMessageEdit", "message-update", next.guild?.id, runtime.handleMessageCreate(next));
      });
      client.on("channelDelete", channel => guard("handleChannelDelete", "channel-delete", channel.guild?.id, runtime.handleChannelDelete(channel)));
    }
  };
}
