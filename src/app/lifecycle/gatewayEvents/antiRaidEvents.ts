import type { AntiRaidRuntime } from "../../../features/anti-raid/antiRaidRuntime.js";
import type { StructureChangeKind } from "../../../features/server-structure/serverStructureActions.js";
import type { ServerStructureGuardRuntime } from "../../../features/server-structure/serverStructureGuardRuntime.js";
import { adaptStructureGuardGuild } from "../../runtime/serverStructureGuildAdapter.js";
import type { OwnStructureChanges } from "../../runtime/ownStructureChanges.js";
import type { ResourceEvent } from "../guildEventFeed.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function antiRaidEvents(
  runtime: AntiRaidRuntime,
  structureGuard: ServerStructureGuardRuntime,
  ownStructureChanges: OwnStructureChanges
): GatewayEventModule {
  return {
    name: "anti-raid",
    register({ guildEvents, messages, logger, errorDetail, track }) {
      const watch = (event: string, run: () => Promise<unknown>): void => {
        track(`antiRaid:${event}`, run()).catch(err => logger("ERROR", "ANTI_RAID", `Observarea ${event} a esuat`, errorDetail(err)));
      };
      const structureEvent = (kind: StructureChangeKind, event: ResourceEvent<unknown>): void => {
        const deleted = kind === "channelDelete" || kind === "roleDelete";
        const guild = adaptStructureGuardGuild(event.guild, event.guildId, ownStructureChanges, event.at);
        watch(kind, () => structureGuard.handleStructureChange(guild, kind, event.resourceId, deleted ? event.state : null, event.managed));
      };
      messages.subscribe((message, change) => {
        if (change === "edited") return;
        watch("messageCreate", () => runtime.observeMessage(message.guildId, {
          actorId: message.authorId,
          bot: message.bot,
          channelId: message.channelId,
          content: message.text,
          mentionCount: message.mentionCount,
          attachmentCount: message.attachments.length,
          at: Date.now()
        }));
      });
      guildEvents.on("guildMemberAdd", ({ guildId, memberId, bot }) => {
        if (bot) watch("guildMemberAdd", () => runtime.observeBotJoin(guildId, memberId));
      });
      guildEvents.on("channelCreate", event => structureEvent("channelCreate", event));
      guildEvents.on("channelDelete", event => structureEvent("channelDelete", event));
      guildEvents.on("roleCreate", event => structureEvent("roleCreate", event));
      guildEvents.on("roleDelete", event => structureEvent("roleDelete", event));
    }
  };
}
