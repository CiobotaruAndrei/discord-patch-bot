import { matchesCommand } from "../command-registry/commandMatch.js";
import type { AlwaysReplies, BaseChatInputInteraction, StringOption } from "./discordInteractionPorts.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import { createProtectedResourceRepository } from "../command-security/guards/protectedResourceRepository.js";
import type { ProtectedResourceModelLike } from "../command-security/guards/protectedResourceRepository.js";
import { captureSnapshot, isProtectedResourceType } from "../command-security/guards/protectedResourceTypes.js";
import type { ProtectedResourceType } from "../command-security/guards/protectedResourceTypes.js";
import { evaluateProtectionReadiness } from "../command-security/guards/protectedResourceReadiness.js";
import type { GuardCapability, ReadinessInput } from "../command-security/guards/protectedResourceReadiness.js";
import {
  adaptPreventionPort,
  applyChannelPrevention,
  describePrevention,
  memberOverwriteTargets,
  planChannelPrevention,
  preventionGaps,
  preventionHolds,
  restoreChannelPrevention
} from "../command-security/guards/protectedResourcePrevention.js";
import type { PreventionOutcome, PreventionTarget, RestoredTarget } from "../command-security/guards/protectedResourcePrevention.js";
import { botHighestRolePosition, fieldAt, identifier } from "../../shared/discordGuildReading.js";
import { callMethod, recordsInCollection } from "../../shared/objectMethods.js";
import { isRecord, numberOrNull, recordOf, textOrNull } from "../../shared/unknownValues.js";
import { protectedResourceLines } from "../command-presentation/protectedResourceMessages.js";
import { sendTextPages } from "../command-presentation/textPagination.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { isGuildOwnerOrGlobalCode } from "../command-security/admin-access/adminAccessResolver.js";

const CATEGORY_CHANNEL_TYPE = 4;

type Guild = {
  id: string;
  ownerId?: string;
  fetchOwner?: () => Promise<{ id?: string; user?: { id?: string } | null } | null>;
  members?: { me?: unknown; cache?: { get?: (id: string) => unknown }; fetch?: (id: string) => Promise<unknown> };
  channels?: { cache?: { get?: (id: string) => unknown } };
  roles?: { cache?: { get?: (id: string) => unknown; values?: () => Iterable<unknown> } };
};

type Interaction = BaseChatInputInteraction<Guild> & AlwaysReplies & {
  user?: { id?: string } | null;
  globalAccessCodeAuthorized?: boolean;
  options?: StringOption;
};

type Deps = {
  ProtectedResourceModel: ProtectedResourceModelLike;
};

function isProtectedResourceInteraction(interaction: unknown): boolean {
  return matchesCommand(interaction, { commandNames: ["protected-resource"], requireGuild: false });
}

function hasPermission(holder: unknown, flag: string): boolean {
  return callMethod(recordOf(holder).permissions, "has", flag) === true;
}

function readBotCapability(guild: Guild): GuardCapability {
  const me = guild.members?.me;
  return {
    botHighestRolePosition: botHighestRolePosition(guild),
    botCanManageChannels: hasPermission(me, "ManageChannels"),
    botCanManageRoles: hasPermission(me, "ManageRoles"),
    botCanViewAuditLog: hasPermission(me, "ViewAuditLog")
  };
}

interface GuildRole {
  id: string;
  name: string;
  position: number;
  administrator: boolean;
  managesChannels: boolean;
  managesRoles: boolean;
}

function guildRoles(guild: Guild): GuildRole[] {
  return recordsInCollection(guild.roles?.cache).flatMap(role => {
    const id = identifier(role.id);
    if (!id) return [];
    return [{
      id,
      name: textOrNull(role.name) ?? id,
      position: numberOrNull(role.position) ?? 0,
      administrator: hasPermission(role, "Administrator"),
      managesChannels: hasPermission(role, "ManageChannels"),
      managesRoles: hasPermission(role, "ManageRoles")
    }];
  });
}

function readinessInputFor(
  type: ProtectedResourceType,
  guild: Guild,
  resource: Record<string, unknown>
): ReadinessInput {
  const roles = guildRoles(guild);
  if (type === "role") {
    const position = numberOrNull(resource.position) ?? 0;
    const managers = roles.filter(role => role.id !== resource.id && (role.administrator || role.managesRoles));
    return {
      type: "role",
      rolePosition: position,
      rolesBelow: managers.filter(role => role.position < position),
      rolesAbove: managers.filter(role => role.position >= position)
    };
  }
  return {
    type,
    managerRoles: roles.filter(role => role.administrator || role.managesChannels),
    managerMembers: channelManagerMembers(guild, resource)
  };
}

function botOwnRoleIds(guild: Guild): Set<string> {
  const me = guild.members?.me;
  const held = [recordOf(me), ...recordsInCollection(fieldAt(me, "roles", "cache"))];
  return new Set(held.flatMap(entry => identifier(entry.id) ?? []));
}

function channelManagerMembers(guild: Guild, resource: unknown): { id: string; administrator: boolean }[] {
  const members: { id: string; administrator: boolean }[] = [];
  for (const memberId of memberOverwriteTargets(resource)) {
    const member = guild.members?.cache?.get?.(memberId) ?? null;
    members.push({ id: memberId, administrator: hasPermission(member, "Administrator") });
  }
  return members;
}

function preventionTargets(guild: Guild, resource: unknown): PreventionTarget[] {
  const botRoleIds = botOwnRoleIds(guild);
  const targets: PreventionTarget[] = guildRoles(guild)
    .filter(role => (role.administrator || role.managesChannels) && !botRoleIds.has(role.id))
    .map(role => ({ id: role.id, name: role.name, kind: "role" as const, administrator: role.administrator }));
  for (const member of channelManagerMembers(guild, resource)) {
    targets.push({ id: member.id, name: `membru ${member.id}`, kind: "member", administrator: member.administrator });
  }
  return targets;
}

async function runPrevention(guild: Guild, resource: unknown): Promise<PreventionOutcome | null> {
  const port = adaptPreventionPort(resource);
  if (!port) return null;
  return applyChannelPrevention(planChannelPrevention(preventionTargets(guild, resource)), port);
}

function buildCommandHandler(deps: Deps): CommandHandler<Interaction> {
  const repository = createProtectedResourceRepository(deps.ProtectedResourceModel);

  function resolveResource(guild: Guild, type: ProtectedResourceType, targetId: string): Record<string, unknown> | null {
    const cache = type === "role" ? guild.roles?.cache : guild.channels?.cache;
    const resource = callMethod(cache, "get", targetId);
    return isRecord(resource) ? resource : null;
  }

  async function addResource(interaction: Interaction, guild: Guild, actorId: string): Promise<unknown> {
    const rawType = interaction.options?.getString?.("type", false) ?? "";
    const targetId = (interaction.options?.getString?.("target", false) ?? "").trim();
    if (!isProtectedResourceType(rawType)) {
      return interaction.reply({ content: "Alege `type`: channel, category sau role.", ephemeral: true });
    }
    if (!/^\d{17,20}$/.test(targetId)) {
      return interaction.reply({ content: "`target` trebuie sa fie ID-ul resursei, adica 17-20 de cifre.", ephemeral: true });
    }

    const resource = resolveResource(guild, rawType, targetId);
    if (!resource) {
      return interaction.reply({ content: `Nu am gasit resursa \`${targetId}\` pe acest server.`, ephemeral: true });
    }
    const channelType = numberOrNull(resource.type);
    if (rawType === "category" && channelType !== CATEGORY_CHANNEL_TYPE) {
      return interaction.reply({ content: `Resursa \`${targetId}\` nu este o categorie.`, ephemeral: true });
    }
    if (rawType === "channel" && channelType === CATEGORY_CHANNEL_TYPE) {
      return interaction.reply({ content: `Resursa \`${targetId}\` este o categorie; foloseste \`type:category\`.`, ephemeral: true });
    }

    const verdict = evaluateProtectionReadiness(readBotCapability(guild), readinessInputFor(rawType, guild, resource));
    const outcome = await repository.add({
      guildId: guild.id,
      resourceId: targetId,
      type: rawType,
      addedBy: actorId,
      snapshot: captureSnapshot(resource),
      degraded: verdict.degraded,
      degradedReasons: verdict.reasons,
      preventionApplied: false,
      preventionTargets: []
    });

    if (outcome.kind === "already-protected") {
      return interaction.reply({ content: `Resursa \`${targetId}\` este deja protejata.`, ephemeral: true });
    }
    if (outcome.kind === "limit-reached") {
      return interaction.reply({
        content: `Limita de ${outcome.limit} resurse protejate a fost atinsa. Scoate una cu \`action:remove\` inainte sa adaugi alta.`,
        ephemeral: true
      });
    }

    const prevention = rawType === "role" ? null : await runPrevention(guild, resource);
    const reasons = [...verdict.reasons, ...(prevention ? preventionGaps(prevention) : [])];
    const degraded = reasons.length > 0;
    await repository.markReadiness(
      guild.id,
      targetId,
      degraded,
      reasons,
      prevention !== null && preventionHolds(prevention),
      prevention?.restorePoints ?? []
    ).catch(() => false);

    const suffix = degraded
      ? `\nMarcata **degraded**:\n${reasons.map(reason => `- ${reason}`).join("\n")}`
      : "\nProtectie completa: prevenirea si restaurarea sunt posibile.";
    const preventionNote = prevention ? `\n${describePrevention(prevention)}` : "";
    return interaction.reply({
      content: `Resursa \`${targetId}\` a fost adaugata, cu snapshot salvat. Prevenirea pe canal (Manage Channels) se aplica imediat si se restaureaza la \`action:remove\`; aplicarea automata in afara raidurilor porneste cu \`/start moderation-guard\`.${suffix}${preventionNote}`,
      ephemeral: true
    });
  }

  async function undoPrevention(
    guild: Guild,
    targetId: string,
    saved: readonly RestoredTarget[]
  ): Promise<number> {
    if (saved.length === 0) return 0;
    const port = adaptPreventionPort(callMethod(guild.channels?.cache, "get", targetId));
    if (!port) return 0;
    return restoreChannelPrevention(port, saved).catch(() => 0);
  }

  async function removeResource(interaction: Interaction, guild: Guild): Promise<unknown> {
    const rawType = (interaction.options?.getString?.("type", false) ?? "").trim();
    if (rawType && !isProtectedResourceType(rawType)) {
      return interaction.reply({ content: "Alege `type`: channel, category sau role.", ephemeral: true });
    }
    const targetId = (interaction.options?.getString?.("target", false) ?? "").trim();
    if (!/^\d{17,20}$/.test(targetId)) {
      return interaction.reply({ content: "`target` trebuie sa fie ID-ul resursei, adica 17-20 de cifre.", ephemeral: true });
    }
    const record = await repository.read(guild.id, targetId).catch(() => null);
    if (record && rawType && record.type !== rawType) {
      return interaction.reply({ content: `Resursa \`${targetId}\` este protejata ca \`${record.type}\`, nu \`${rawType}\`.`, ephemeral: true });
    }
    const restored = await undoPrevention(guild, targetId, record?.preventionTargets ?? []);
    const removed = await repository.remove(guild.id, targetId);
    const restoreNote = restored > 0
      ? ` Accesul Manage Channels restrictionat preventiv a fost restaurat pentru ${restored} tinte.`
      : "";
    return interaction.reply({
      content: removed
        ? `Resursa \`${targetId}\` nu mai este protejata. Resursa in sine nu a fost stearsa.${restoreNote}`
        : `Resursa \`${targetId}\` nu era protejata.`,
      ephemeral: true
    });
  }

  async function handle(interaction: Interaction): Promise<unknown> {
    const guild = interaction.guild;
    const actorId = interaction.user?.id;
    if (!guild || !actorId) {
      return interaction.reply({ content: "Comanda este disponibila doar pe server.", ephemeral: true });
    }
    if (!(await isGuildOwnerOrGlobalCode(interaction))) {
      return interaction.reply({ content: "Doar proprietarul serverului poate administra resursele protejate.", ephemeral: true });
    }

    const action = interaction.options?.getString?.("action", true) ?? "list";
    if (action === "add") return addResource(interaction, guild, actorId);
    if (action === "remove") return removeResource(interaction, guild);

    const records = await repository.list(guild.id);
    return sendTextPages(
      interaction,
      protectedResourceLines(records),
      "Nicio resursa protejata. Adauga una cu `/protected-resource action:add type:<channel|category|role> target:<id>`.",
      true
    );
  }

  return {
    canHandle: (interaction: unknown): interaction is Interaction => isProtectedResourceInteraction(interaction),
    handle
  };
}

export default { buildCommandHandler };

export const PROTECTED_RESOURCE_HANDLER_KEYS = ["ProtectedResourceModel"] as const;

export type ProtectedResourceKeysProof = Proven<ExactKeys<Parameters<typeof buildCommandHandler>[0], typeof PROTECTED_RESOURCE_HANDLER_KEYS>>;
