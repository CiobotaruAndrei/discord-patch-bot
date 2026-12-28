import type { ServerEventLogGatewayRuntime } from "../lifecycleContracts.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function serverEventLogEvents(runtime: ServerEventLogGatewayRuntime): GatewayEventModule {
  return {
    name: "server-event-log",
    register({ client, logger, errorDetail, track }) {
      const record = (event: string, work: Promise<void>): void => {
        track(`serverEventLog:${event}`, work).catch(err => logger("ERROR", "SERVER_EVENT_LOG", `Inregistrarea evenimentului ${event} a esuat`, errorDetail(err)));
      };
      client.on("guildMemberAdd", member => record("member-add", runtime.handleGuildMemberAdd(member)));
      client.on("channelCreate", channel => record("channel-create", runtime.handleChannelCreate(channel)));
      client.on("channelDelete", channel => record("channel-delete", runtime.handleChannelDelete(channel)));
      client.on("roleCreate", role => record("role-create", runtime.handleRoleCreate(role)));
      client.on("roleDelete", role => record("role-delete", runtime.handleRoleDelete(role)));
      client.on("guildBanAdd", ban => record("ban-add", runtime.handleGuildBanAdd(ban)));
      client.on("guildBanRemove", ban => record("ban-remove", runtime.handleGuildBanRemove(ban)));
      client.on("guildMemberRemove", member => record("member-remove", runtime.handleGuildMemberRemove(member)));
      client.on("guildMemberUpdate", (previous, next) => {
        if (next) record("member-timeout", runtime.handleGuildMemberTimeout(previous, next));
      });
    }
  };
}
