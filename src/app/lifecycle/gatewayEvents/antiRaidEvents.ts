import { tr } from "../../../shared/language/botLanguage.js";
import type { AntiRaidRuntime } from "../../../features/anti-raid/antiRaidRuntime.js";
import type { StructureChangeKind } from "../../../features/server-structure/serverStructureActions.js";
import type { ServerStructureGuardRuntime } from "../../../features/server-structure/serverStructureGuardRuntime.js";
import { adaptStructureGuardGuild } from "../../runtime/serverStructureGuildAdapter.js";
import type { OwnStructureChanges } from "../../runtime/ownStructureChanges.js";
import type { ResourceEvent } from "../guildEventFeed.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";
import { createProtectionGuard } from "../protectionGuard.js";

export function antiRaidEvents(
  runtime: AntiRaidRuntime,
  structureGuard: ServerStructureGuardRuntime,
  ownStructureChanges: OwnStructureChanges
): GatewayEventModule {
  return {
    name: "anti-raid",
    register(context) {
      const { guildEvents, messages } = context;
      const guarded = createProtectionGuard("ANTI_RAID", context);
      const watch = (event: string, guildId: string, run: () => Promise<unknown>): void =>
        guarded({ label: `antiRaid:${event}`, event, guildId, alert: { kind: "security:anti-raid", title: () => tr`Protectia anti-raid a esuat` } }, run);
      const structureEvent = (kind: StructureChangeKind, event: ResourceEvent<unknown>): void => {
        const deleted = kind === "channelDelete" || kind === "roleDelete";
        const guild = adaptStructureGuardGuild(event.guild, event.guildId, ownStructureChanges, event.at);
        watch(kind, event.guildId, () => structureGuard.handleStructureChange(guild, kind, event.resourceId, deleted ? event.state : null, event.managed));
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
      guildEvents.on("guildMemberAdd", ({ guildId, memberId, bot }) => {
        if (bot) watch("guildMemberAdd", guildId, () => runtime.observeBotJoin(guildId, memberId));
      });
      const noteChange = ({ guildId }: { guildId: string }): void => runtime.noteStructureChange(guildId);
      for (const event of ["channelCreate", "channelUpdate", "channelDelete", "roleCreate", "roleUpdate", "roleDelete", "webhooksUpdate"] as const) guildEvents.on(event, noteChange);
      guildEvents.on("channelCreate", event => structureEvent("channelCreate", event));
      guildEvents.on("channelDelete", event => structureEvent("channelDelete", event));
      guildEvents.on("roleCreate", event => structureEvent("roleCreate", event));
      guildEvents.on("roleDelete", event => structureEvent("roleDelete", event));
    }
  };
}
