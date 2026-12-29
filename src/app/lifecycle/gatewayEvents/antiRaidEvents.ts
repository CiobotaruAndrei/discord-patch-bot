import type { AntiRaidRuntime } from "../../../features/anti-raid/antiRaidRuntime.js";
import { captureSnapshot } from "../../../features/protected-resources/protectedResourceTypes.js";
import type { StructureChangeKind } from "../../../features/server-structure/serverStructureActions.js";
import type { ServerStructureGuardRuntime } from "../../../features/server-structure/serverStructureGuardRuntime.js";
import { identifierAt } from "../../../shared/discordGuildReading.js";
import { recordOf } from "../../../shared/unknownValues.js";
import { adaptStructureGuardGuild } from "../../runtime/serverStructureGuildAdapter.js";
import type { OwnStructureChanges } from "../../runtime/ownStructureChanges.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function antiRaidEvents(
  runtime: AntiRaidRuntime,
  structureGuard: ServerStructureGuardRuntime,
  ownStructureChanges: OwnStructureChanges
): GatewayEventModule {
  return {
    name: "anti-raid",
    register({ client, messages, logger, errorDetail, track }) {
      const watch = (event: string, guildId: string | undefined, run: () => Promise<unknown>): void => {
        if (!guildId) return;
        track(`antiRaid:${event}`, run()).catch(err => logger("ERROR", "ANTI_RAID", `Observarea ${event} a esuat`, errorDetail(err)));
      };
      const structureEvent = (event: StructureChangeKind, rawResource: unknown): void => {
        const { guild: rawGuild, managed } = recordOf(rawResource);
        const resourceId = identifierAt(rawResource, "id");
        const guildId = identifierAt(rawGuild, "id");
        if (!guildId || !resourceId) return;
        const deleted = event === "channelDelete" || event === "roleDelete";
        const adapted = adaptStructureGuardGuild(rawGuild, ownStructureChanges);
        if (adapted) {
          const snapshot = deleted ? captureSnapshot(rawResource) : null;
          watch(event, guildId, () => structureGuard.handleStructureChange(adapted, event, resourceId, snapshot, managed === true));
          return;
        }
        const surface = event === "roleCreate" || event === "roleDelete" ? "role" : "channel";
        watch(event, guildId, () => runtime.observeStructureChange(guildId, resourceId, null, { surface, action: deleted ? "delete" : "create" }));
      };
      messages.subscribe((message, change) => {
        if (change === "edited") return;
        watch("messageCreate", message.guildId, () => runtime.observeMessage(message.guildId, {
          actorId: message.authorId,
          bot: message.bot,
          channelId: message.channelId,
          content: message.text,
          mentionCount: message.mentionCount,
          attachmentCount: message.attachments.length,
          at: Date.now()
        }));
      });
      client.on("guildMemberAdd", member => {
        const guildId = member.guild?.id;
        const memberId = member.user?.id ?? member.id;
        if (!guildId || !memberId || member.user?.bot !== true) return;
        watch("guildMemberAdd", guildId, () => runtime.observeBotJoin(guildId, memberId));
      });
      client.on("channelCreate", channel => structureEvent("channelCreate", channel));
      client.on("channelDelete", channel => structureEvent("channelDelete", channel));
      client.on("roleCreate", role => structureEvent("roleCreate", role));
      client.on("roleDelete", role => structureEvent("roleDelete", role));
    }
  };
}
