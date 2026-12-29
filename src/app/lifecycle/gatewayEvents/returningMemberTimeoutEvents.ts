import type { ReturningMemberTimeoutRuntime } from "../../../features/moderation/returningMemberTimeout.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function returningMemberTimeoutEvents(runtime: ReturningMemberTimeoutRuntime): GatewayEventModule {
  return {
    name: "returning-member-timeout",
    register({ guildEvents, track }) {
      guildEvents.on("guildMemberAdd", ({ member }) => { track("returningMemberTimeout", runtime.handleGuildMemberAdd(member)).catch(() => null); });
    }
  };
}
