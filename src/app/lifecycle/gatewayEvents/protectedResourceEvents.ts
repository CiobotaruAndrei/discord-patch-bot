import type { AuditEntryClaim } from "../../../features/protected-resources/auditEntryClaim.js";
import type { EnforcementOutcome, ProtectedResourceGuild, ProtectedResourceRuntime } from "../../../features/protected-resources/protectedResourceRuntime.js";
import { adaptProtectedResourceGuild } from "../../runtime/protectedResourceGuildAdapter.js";
import type { OwnStructureChanges } from "../../runtime/ownStructureChanges.js";
import type { ResourceEvent, ResourceUpdateEvent } from "../guildEventFeed.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function protectedResourceEvents(
  runtime: ProtectedResourceRuntime,
  auditEntryClaim: AuditEntryClaim,
  ownStructureChanges: OwnStructureChanges
): GatewayEventModule {
  return {
    name: "protected-resource",
    register({ guildEvents, logger, adminAlert, errorMessage, errorDetail, track }) {
      const processedAuditEntries = new Set<string>();
      const claimAuditEntry = (guildId: string, entryId: string) => auditEntryClaim.claim(guildId, entryId);
      const guard = (name: string, event: ResourceEvent<unknown>, review: (guild: ProtectedResourceGuild) => Promise<EnforcementOutcome>): void => {
        const { guildId } = event;
        const guild = adaptProtectedResourceGuild(event.guild, guildId, ownStructureChanges, event.at, processedAuditEntries, { claimAuditEntry });
        track(`protectedResource:${name}`, review(guild)).catch(err => {
          logger("ERROR", "PROTECTED_RESOURCE", `Protectia resursei la ${name} a esuat`, errorDetail(err));
          adminAlert("security:protected-resource", "Protectia resurselor critice a esuat", errorMessage(err), guildId).catch(() => null);
        });
      };
      const updated = (name: string, event: ResourceUpdateEvent<unknown>): void =>
        guard(name, event, guild => runtime.handleResourceUpdate(guild, event.resourceId, event.state, event.previousState));
      const deleted = (name: string, event: ResourceEvent<unknown>): void =>
        guard(name, event, guild => runtime.handleResourceDelete(guild, event.resourceId));
      guildEvents.on("channelUpdate", event => updated("channelUpdate", event));
      guildEvents.on("channelDelete", event => deleted("channelDelete", event));
      guildEvents.on("roleUpdate", event => updated("roleUpdate", event));
      guildEvents.on("roleDelete", event => deleted("roleDelete", event));
    }
  };
}
