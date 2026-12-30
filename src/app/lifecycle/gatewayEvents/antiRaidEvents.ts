import { createFailureLog } from "../../../shared/failureLog.js";
import { timeNow } from "../../../shared/clock.js";
import { tr } from "../../../shared/language/botLanguage.js";
import type { AntiRaidRuntime } from "../../../features/anti-raid/antiRaidRuntime.js";
import type { ObservedChange, PermittedChangeMemory } from "../../../features/anti-raid/permittedChangeMemory.js";
import type { StructureChangeKind } from "../../../features/server-structure/serverStructureActions.js";
import type { ServerStructureGuardRuntime, StructureGuardOutcome } from "../../../features/server-structure/serverStructureGuardRuntime.js";
import { rollbackFailed } from "../../../features/server-structure/serverStructureRollback.js";
import { adaptStructureGuardGuild } from "../../runtime/serverStructureGuildAdapter.js";
import { trackChanges, type HandledChanges } from "../../../features/change-review/handledChanges.js";
import type { ObservedStructureChanges } from "../../runtime/observedStructureChanges.js";
import type { OwnStructureChanges } from "../../runtime/ownStructureChanges.js";
import type { ResourceEvent } from "../guildEventFeed.js";
import type { GatewayEventModule } from "./gatewayEventModule.js";
import { createProtectionGuard } from "../protectionGuard.js";

const LEFT_FOR_LATER: ReadonlySet<StructureGuardOutcome["kind"]> = new Set<StructureGuardOutcome["kind"]>(["guard-unavailable", "approval-unreadable", "protected-resource"]);

function failedRollback(outcome: StructureGuardOutcome): boolean {
  return outcome.kind === "sanctioned" && rollbackFailed(outcome.rollback);
}

export function antiRaidEvents(
  runtime: AntiRaidRuntime,
  structureGuard: ServerStructureGuardRuntime,
  ownStructureChanges: OwnStructureChanges,
  permitted: PermittedChangeMemory,
  observed: ObservedStructureChanges,
  handledChanges: HandledChanges
): GatewayEventModule {
  return {
    name: "anti-raid",
    register(context) {
      const { guildEvents, messages } = context;
      const guarded = createProtectionGuard("ANTI_RAID", context);
      const failures = createFailureLog(context.logger, "STRUCTURE_GUARD");
      const watch = (event: string, guildId: string, run: () => Promise<unknown>): void =>
        guarded({ label: `antiRaid:${event}`, event, guildId, alert: { kind: "security:anti-raid", title: () => tr`Protectia anti-raid a esuat` } }, run);
      const structureEvent = (kind: StructureChangeKind, event: ResourceEvent<unknown>): void => {
        const deleted = kind === "channelDelete" || kind === "roleDelete";
        const tracker = trackChanges(handledChanges, event.guildId);
        const guild = adaptStructureGuardGuild(event.guild, event.guildId, ownStructureChanges, failures, event.at, undefined, tracker);
        const reviewed = observed.reviewing(kind, event.resourceId, { state: event.state, managed: event.managed });
        watch(kind, event.guildId, async () => {
          const outcome = await structureGuard.handleStructureChange(guild, kind, event.resourceId, deleted ? event.state : null, event.managed).finally(reviewed);
          if (!LEFT_FOR_LATER.has(outcome.kind) && !failedRollback(outcome)) await tracker.settle();
          if (outcome.kind !== "allowed-approval") return;
          await permitted.remember(event.guildId, {
            at: new Date(event.at), kind: kind === "roleCreate" || kind === "roleDelete" ? "role" : "channel", resourceId: event.resourceId, before: null, after: deleted ? null : event.state
          });
        });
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
          at: timeNow()
        }));
      });
      guildEvents.on("guildMemberAdd", ({ guildId, memberId, bot }) => {
        if (bot) watch("guildMemberAdd", guildId, () => runtime.observeBotJoin(guildId, memberId));
      });
      const noteChange = ({ guildId }: { guildId: string }): void => runtime.noteStructureChange(guildId);
      for (const event of ["channelCreate", "channelUpdate", "channelDelete", "roleCreate", "roleUpdate", "roleDelete", "webhooksUpdate"] as const) guildEvents.on(event, noteChange);
      const ownerEvent = (name: string, event: ResourceEvent<unknown>, observe: (change: ObservedChange) => Promise<unknown>): void => {
        if (!event.managed) watch(`owner:${name}`, event.guildId, () => observe({ guildId: event.guildId, guild: event.guild, resourceId: event.resourceId, at: event.at }));
      };
      guildEvents.on("channelUpdate", event => ownerEvent("channelUpdate", event, change => permitted.updated("channel", change, event.previousState, event.state)));
      guildEvents.on("roleUpdate", event => ownerEvent("roleUpdate", event, change => permitted.updated("role", change, event.previousState, event.state)));
      guildEvents.on("channelCreate", event => ownerEvent("channelCreate", event, change => permitted.created("channel", change, event.state)));
      guildEvents.on("roleCreate", event => ownerEvent("roleCreate", event, change => permitted.created("role", change, event.state)));
      guildEvents.on("channelDelete", event => ownerEvent("channelDelete", event, change => permitted.deleted("channel", change)));
      guildEvents.on("roleDelete", event => ownerEvent("roleDelete", event, change => permitted.deleted("role", change)));
      guildEvents.on("webhooksUpdate", event => ownerEvent("webhooksUpdate", event, change => permitted.webhooksChanged(change)));
      guildEvents.on("channelCreate", event => structureEvent("channelCreate", event));
      guildEvents.on("channelDelete", event => structureEvent("channelDelete", event));
      guildEvents.on("roleCreate", event => structureEvent("roleCreate", event));
      guildEvents.on("roleDelete", event => structureEvent("roleDelete", event));
    }
  };
}
