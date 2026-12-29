import type { AntiRaidRuntime } from "../../../features/command-security/anti-raid/antiRaidRuntime.js";
import { captureSnapshot } from "../../../features/command-security/guards/protectedResourceTypes.js";
import type { StructureChangeKind } from "../../../features/command-security/guards/serverStructureActions.js";
import type { ServerStructureGuardRuntime } from "../../../features/command-security/guards/serverStructureGuardRuntime.js";
import { identifierAt } from "../../../shared/discordGuildReading.js";
import { recordOf } from "../../../shared/unknownValues.js";
import { visibleMessage } from "../../../shared/visibleMessage.js";
import { adaptStructureGuardGuild } from "../../runtime/serverStructureGuildAdapter.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";

export function antiRaidEvents(runtime: AntiRaidRuntime, structureGuard: ServerStructureGuardRuntime): GatewayEventModule {
  return {
    name: "anti-raid",
    register({ client, logger, errorDetail, track }) {
      const watch = (event: string, guildId: string | undefined, run: () => Promise<unknown>): void => {
        if (!guildId) return;
        track(`antiRaid:${event}`, run()).catch(err => logger("ERROR", "ANTI_RAID", `Observarea ${event} a esuat`, errorDetail(err)));
      };
      const structureEvent = (event: StructureChangeKind, rawResource: unknown): void => {
        const rawGuild = recordOf(rawResource).guild;
        const resourceId = identifierAt(rawResource, "id");
        const guildId = identifierAt(rawGuild, "id");
        if (!guildId || !resourceId) return;
        const deleted = event === "channelDelete" || event === "roleDelete";
        const adapted = adaptStructureGuardGuild(rawGuild);
        if (adapted) {
          const snapshot = deleted ? captureSnapshot(rawResource) : null;
          watch(event, guildId, () => structureGuard.handleStructureChange(adapted, event, resourceId, snapshot));
          return;
        }
        const surface = event === "roleCreate" || event === "roleDelete" ? "role" : "channel";
        watch(event, guildId, () => runtime.observeStructureChange(guildId, resourceId, null, { surface, action: deleted ? "delete" : "create" }));
      };
      client.on("messageCreate", message => {
        const guildId = message.guild?.id;
        const actorId = message.author?.id;
        if (!guildId || !actorId || (client.user?.id && actorId === client.user.id)) return;
        const { text, attachments } = visibleMessage(message);
        const mentions = message.mentions;
        const mentionCount = (mentions?.users?.size ?? 0)
          + (mentions?.roles?.size ?? 0)
          + (mentions?.everyone === true ? 1 : 0);
        watch("messageCreate", guildId, () => runtime.observeMessage(guildId, {
          actorId,
          bot: message.author?.bot === true,
          channelId: message.channel?.id ?? null,
          content: text,
          mentionCount,
          attachmentCount: attachments.length,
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
