import type { AuditEntryClaim } from "../../../features/protected-resources/auditEntryClaim.js";
import type { ProtectedResourceRuntime } from "../../../features/protected-resources/protectedResourceRuntime.js";
import { identifierAt } from "../../../shared/discordGuildReading.js";
import { textOrNull } from "../../../shared/unknownValues.js";
import { adaptProtectedResourceGuild } from "../../runtime/protectedResourceGuildAdapter.js";
import type { OwnStructureChanges } from "../../runtime/ownStructureChanges.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function protectedResourceEvents(
  runtime: ProtectedResourceRuntime,
  auditEntryClaim: AuditEntryClaim,
  ownStructureChanges: OwnStructureChanges
): GatewayEventModule {
  return {
    name: "protected-resource",
    register({ client, logger, adminAlert, errorMessage, errorDetail, track }) {
      const processedAuditEntries = new Set<string>();
      const claimAuditEntry = (guildId: string, entryId: string) => auditEntryClaim.claim(guildId, entryId);
      const guard = (event: string, rawGuild: unknown, rawResourceId: unknown, current: unknown, previous: unknown = null): void => {
        const guildId = identifierAt(rawGuild, "id");
        const resourceId = textOrNull(rawResourceId);
        if (!guildId || !resourceId) return;
        const adapted = adaptProtectedResourceGuild(rawGuild, guildId, ownStructureChanges, Date.now, processedAuditEntries, { claimAuditEntry });
        const run = current === null
          ? runtime.handleResourceDelete(adapted, resourceId)
          : runtime.handleResourceUpdate(adapted, resourceId, current, previous);
        track(`protectedResource:${event}`, run).catch(err => {
          logger("ERROR", "PROTECTED_RESOURCE", `Protectia resursei la ${event} a esuat`, errorDetail(err));
          adminAlert("security:protected-resource", "Protectia resurselor critice a esuat", errorMessage(err), guildId).catch(() => null);
        });
      };
      client.on("channelUpdate", (previous, next) => {
        if (next) guard("channelUpdate", next.guild, next.id, next, previous);
      });
      client.on("channelDelete", channel => guard("channelDelete", channel?.guild, channel?.id, null));
      client.on("roleUpdate", (previous, next) => {
        if (next) guard("roleUpdate", next.guild, next.id, next, previous);
      });
      client.on("roleDelete", role => guard("roleDelete", role?.guild, role?.id, null));
    }
  };
}
