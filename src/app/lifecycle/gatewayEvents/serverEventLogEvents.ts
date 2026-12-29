import type { ServerEventLogGatewayRuntime } from "../lifecycleContracts.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function serverEventLogEvents(runtime: ServerEventLogGatewayRuntime): GatewayEventModule {
  return {
    name: "server-event-log",
    register({ guildEvents, logger, errorDetail, track }) {
      const record = (event: string, work: Promise<void>): void => {
        track(`serverEventLog:${event}`, work).catch(err => logger("ERROR", "SERVER_EVENT_LOG", `Inregistrarea evenimentului ${event} a esuat`, errorDetail(err)));
      };
      guildEvents.on("guildMemberAdd", ({ member }) => record("member-add", runtime.handleGuildMemberAdd(member)));
      guildEvents.on("channelCreate", ({ resource }) => record("channel-create", runtime.handleChannelCreate(resource)));
      guildEvents.on("channelDelete", ({ resource }) => record("channel-delete", runtime.handleChannelDelete(resource)));
      guildEvents.on("roleCreate", ({ resource }) => record("role-create", runtime.handleRoleCreate(resource)));
      guildEvents.on("roleDelete", ({ resource }) => record("role-delete", runtime.handleRoleDelete(resource)));
      guildEvents.on("guildBanAdd", ({ member }) => record("ban-add", runtime.handleGuildBanAdd(member)));
      guildEvents.on("guildBanRemove", ({ member }) => record("ban-remove", runtime.handleGuildBanRemove(member)));
      guildEvents.on("guildMemberRemove", ({ member }) => record("member-remove", runtime.handleGuildMemberRemove(member)));
      guildEvents.on("guildMemberUpdate", ({ previous, member }) => record("member-timeout", runtime.handleGuildMemberTimeout(previous, member)));
    }
  };
}
