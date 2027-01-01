import type { ServerStructureGuardDeps } from "../../../features/server-structure/serverStructureGuardRuntime.js";
import { fieldAt } from "../../../shared/discordGuildReading.js";
import { callMethod } from "../../../shared/objectMethods.js";
import type { ProtectionContext } from "./protectionContext.js";

export function structureRaidSignal({ guildOf, antiRaidRuntime }: ProtectionContext): ServerStructureGuardDeps["signalAntiRaid"] {
  return (guildId, resourceId, { actorId, surface, action, approvalChecked, at }) => {
    const member = actorId ? callMethod(fieldAt(guildOf(guildId), "members", "cache"), "get", actorId) : null;
    return antiRaidRuntime.observeStructureChange(
      guildId,
      resourceId,
      actorId ? { id: actorId, bot: fieldAt(member, "user", "bot") === true } : null,
      { surface, action, approvalChecked, at }
    );
  };
}
