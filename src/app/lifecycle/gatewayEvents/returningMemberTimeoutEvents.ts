import { createFailureLog } from "../../../shared/failureLog.js";
import type { ReturningMemberTimeoutRuntime } from "../../../features/moderation/returningMemberTimeout.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function returningMemberTimeoutEvents(runtime: ReturningMemberTimeoutRuntime): GatewayEventModule {
  return {
    name: "returning-member-timeout",
    register({ guildEvents, track, logger }) {
      const failures = createFailureLog(logger, "MODERATION_LIFECYCLE");
      guildEvents.on("guildMemberAdd", ({ member }) => { track("returningMemberTimeout", runtime.handleGuildMemberAdd(member)).catch(failures.instead("track", null)); });
    }
  };
}
