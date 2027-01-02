import { createFailureLog } from "../../../shared/failureLog.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { trackChanges, type HandledChanges } from "../../../features/change-review/handledChanges.js";
import type { EnforcementOutcome, ProtectedResourceGuild, ProtectedResourceRuntime } from "../../../features/protected-resources/protectedResourceRuntime.js";
import { adaptProtectedResourceGuild } from "../../runtime/protectedResourceGuildAdapter.js";
import type { OwnStructureChanges } from "../../runtime/ownStructureChanges.js";
import type { ResourceEvent, ResourceUpdateEvent } from "../guildEventFeed.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";
import { createProtectionGuard } from "../protectionGuard.js";

export function protectedResourceEvents(
  runtime: ProtectedResourceRuntime,
  handledChanges: HandledChanges,
  ownStructureChanges: OwnStructureChanges
): GatewayEventModule {
  return {
    name: "protected-resource",
    register(context) {
      const { guildEvents } = context;
      const guarded = createProtectionGuard("PROTECTED_RESOURCE", context);
      const failures = createFailureLog(context.logger, "PROTECTED_RESOURCE");
      const processedAuditEntries = new Set<string>();
      const claimAuditEntry = (guildId: string, entryId: string) => handledChanges.claim(guildId, entryId);
      const guard = (name: string, event: ResourceEvent<unknown>, review: (guild: ProtectedResourceGuild) => Promise<EnforcementOutcome>): void => {
        const { guildId } = event;
        const alert = { kind: "security:protected-resource" as const, title: () => tr`Protectia resurselor critice a esuat` };
        const tracker = trackChanges(handledChanges, guildId);
        const guild = adaptProtectedResourceGuild(event.guild, guildId, ownStructureChanges, failures, event.at, processedAuditEntries, { claimAuditEntry, tracker });
        guarded({ label: `protectedResource:${name}`, event: name, guildId, alert }, async () => {
          const outcome = await review(guild);
          if (outcome.kind !== "guard-unavailable") await tracker.settle();
        });
      };
      const updated = (name: string, event: ResourceUpdateEvent<unknown>): void =>
        guard(name, event, guild => runtime.handleResourceUpdate(guild, event.resourceId, event.state, event.previousState));
      const deleted = (name: string, event: ResourceEvent<unknown>): void =>
        guard(name, event, guild => runtime.handleResourceDelete(guild, event.resourceId));
      guildEvents.on("channelUpdate", event => {
        const { parentId } = event.previousState;
        if (parentId && !event.state.parentId) ownStructureChanges.rememberLeftCategory(event.resourceId, parentId, event.at);
        updated("channelUpdate", event);
      });
      guildEvents.on("channelDelete", event => deleted("channelDelete", event));
      guildEvents.on("roleUpdate", event => updated("roleUpdate", event));
      guildEvents.on("roleDelete", event => deleted("roleDelete", event));
    }
  };
}
