import type { LoggerFunction } from "../../../shared/logging.js";
import { createFailureLog, type FailureLog } from "../../../shared/failureLog.js";
import { MessageFlags } from "discord.js";
import { matchesCommandAnywhere } from "../../command-routing/commandMatch.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import type { AlwaysReplies, BaseChatInputInteraction, DiscordReplyPayload, StringOption } from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { createProtectedResourceRepository } from "../protectedResourceRepository.js";
import type { ProtectedResourceModelLike } from "../protectedResourceRepository.js";
import { isProtectedResourceType } from "../protectedResourceTypes.js";
import { captureSnapshot } from "../../resource-state/resourceState.js";
import type { ProtectedResourceType } from "../protectedResourceTypes.js";
import { evaluateProtectionReadiness } from "../protectedResourceReadiness.js";
import type { GuardCapability, ReadinessInput } from "../protectedResourceReadiness.js";
import {
  adaptPreventionPort,
  applyChannelPrevention,
  describePrevention,
  memberOverwriteTargets,
  planChannelPrevention,
  preventionGaps,
  preventionHolds,
  restoreChannelPrevention
} from "../protectedResourcePrevention.js";
import type { PreventionOutcome, PreventionTarget, RestoredTarget } from "../protectedResourcePrevention.js";
import { botHighestRolePosition, fieldAt, identifier } from "../../../shared/discordGuildReading.js";
import { callMethod, recordsInCollection } from "../../../shared/objectMethods.js";
import { isRecord, numberOrNull, recordOf, textOrNull } from "../../../shared/unknownValues.js";
import { protectedResourceLines } from "./protectedResourceMessages.js";
import { deferEphemeralResponder, type EphemeralResponder } from "../../command-presentation/ephemeralResponder.js";
import { sendTextPages } from "../../../shared/textPagination.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { isGuildOwnerOrGlobalCode } from "../../admin-access/adminAccessResolver.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";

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
  deferReply?(options: { flags: number }): Promise<unknown>;
  editReply?(payload: DiscordReplyPayload): Promise<unknown>;
};

type Deps = {
  logger: LoggerFunction;
  ProtectedResourceModel: ProtectedResourceModelLike;
};

function isProtectedResourceInteraction(interaction: unknown): boolean {
  return matchesCommandAnywhere(interaction, "protected-resource");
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
    targets.push({ id: member.id, name: tr`membru ${member.id}`, kind: "member", administrator: member.administrator });
  }
  return targets;
}

async function runPrevention(guild: Guild, resource: unknown, failures: FailureLog): Promise<PreventionOutcome | null> {
  const port = adaptPreventionPort(resource);
  if (!port) return null;
  return applyChannelPrevention(planChannelPrevention(preventionTargets(guild, resource)), port, failures);
}

function buildCommandHandler(deps: Deps): CommandHandler<Interaction> {
  const failures = createFailureLog(deps.logger, "PROTECTED_RESOURCE");
  const repository = createProtectedResourceRepository(deps.ProtectedResourceModel);

  function resolveResource(guild: Guild, type: ProtectedResourceType, targetId: string): Record<string, unknown> | null {
    const cache = type === "role" ? guild.roles?.cache : guild.channels?.cache;
    const resource = callMethod(cache, "get", targetId);
    return isRecord(resource) ? resource : null;
  }

  async function addResource(interaction: Interaction, responder: EphemeralResponder, guild: Guild, actorId: string): Promise<unknown> {
    const rawType = optionsOf(interaction, "protected-resource").textIfGiven("type") ?? "";
    const targetId = (optionsOf(interaction, "protected-resource").textIfGiven("target") ?? "").trim();
    if (!isProtectedResourceType(rawType)) {
      return responder.reply({ content: tr`Alege \`type\`: channel, category sau role.`, flags: MessageFlags.Ephemeral });
    }
    if (!/^\d{17,20}$/.test(targetId)) {
      return responder.reply({ content: tr`\`target\` trebuie sa fie ID-ul resursei, adica 17-20 de cifre.`, flags: MessageFlags.Ephemeral });
    }

    const resource = resolveResource(guild, rawType, targetId);
    if (!resource) {
      return responder.reply({ content: tr`Nu am gasit resursa \`${targetId}\` pe acest server.`, flags: MessageFlags.Ephemeral });
    }
    const channelType = numberOrNull(resource.type);
    if (rawType === "category" && channelType !== CATEGORY_CHANNEL_TYPE) {
      return responder.reply({ content: tr`Resursa \`${targetId}\` nu este o categorie.`, flags: MessageFlags.Ephemeral });
    }
    if (rawType === "channel" && channelType === CATEGORY_CHANNEL_TYPE) {
      return responder.reply({ content: tr`Resursa \`${targetId}\` este o categorie; foloseste \`type:category\`.`, flags: MessageFlags.Ephemeral });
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
      return responder.reply({ content: tr`Resursa \`${targetId}\` este deja protejata.`, flags: MessageFlags.Ephemeral });
    }
    if (outcome.kind === "limit-reached") {
      return responder.reply({
        content: tr`Limita de ${outcome.limit} resurse protejate a fost atinsa. Scoate una cu \`action:remove\` inainte sa adaugi alta.`,
        flags: MessageFlags.Ephemeral
      });
    }

    const prevention = rawType === "role" ? null : await runPrevention(guild, resource, failures);
    const reasons = [...verdict.reasons, ...(prevention ? preventionGaps(prevention) : [])];
    const degraded = reasons.length > 0;
    const restorePoints = prevention?.restorePoints ?? [];
    const saved = await repository.markReadiness(
      guild.id,
      targetId,
      degraded,
      reasons,
      prevention !== null && preventionHolds(prevention),
      restorePoints
    ).catch(failures.instead("repository.markReadiness", false, guild.id));
    if (!saved && restorePoints.length > 0) return withdrawResource(responder, guild, targetId, restorePoints);

    if (prevention) await repository.refreshSnapshot(guild.id, targetId, captureSnapshot(resource)).catch(failures.instead("repository.refreshSnapshot", false, guild.id));

    const suffix = degraded
      ? tr`\nMarcata **degraded**:\n${reasons.map(reason => `- ${reason}`).join("\n")}`
      : tr`\nProtectie completa: prevenirea si restaurarea sunt posibile.`;
    const preventionNote = prevention ? `\n${describePrevention(prevention)}` : "";
    const content = tr`Resursa \`${targetId}\` a fost adaugata, cu snapshot salvat. Prevenirea pe canal (Manage Channels) se aplica imediat si se restaureaza la \`action:remove\`; aplicarea automata in afara raidurilor porneste cu \`/start moderation-guard\`.${suffix}${preventionNote}`;
    return sendTextPages(responder, content.split("\n"), content, true);
  }

  async function undoPrevention(
    guild: Guild,
    targetId: string,
    saved: readonly RestoredTarget[]
  ): Promise<number> {
    if (saved.length === 0) return 0;
    const port = adaptPreventionPort(callMethod(guild.channels?.cache, "get", targetId));
    if (!port) return 0;
    return restoreChannelPrevention(port, saved, failures).catch(failures.instead("restoreChannelPrevention", 0, guild.id));
  }

  async function withdrawResource(
    responder: EphemeralResponder,
    guild: Guild,
    targetId: string,
    restorePoints: readonly RestoredTarget[]
  ): Promise<unknown> {
    const restored = await undoPrevention(guild, targetId, restorePoints);
    const withdrawn = await repository.remove(guild.id, targetId).catch(failures.instead("repository.remove", false, guild.id));
    const access = restored === restorePoints.length
      ? tr`Accesul Manage Channels restrictionat a fost restaurat.`
      : tr`Accesul Manage Channels a fost restaurat numai pentru ${restored} din ${restorePoints.length} tinte; verifica manual: ${restorePoints.map(point => point.id).join(", ").slice(0, 900)}.`;
    const next = withdrawn
      ? tr`Incearca din nou comanda.`
      : tr`Inainte sa incerci din nou, ruleaza \`action:remove\` pentru aceeasi resursa.`;
    await responder.reply({
      content: tr`Resursa \`${targetId}\` nu este protejata: baza de date nu a salvat accesul de dinainte, care trebuie restaurat la \`action:remove\`. ${access} ${next}`,
      flags: MessageFlags.Ephemeral
    });
    return handledCommandError("Punctele de restaurare ale resursei protejate nu au putut fi salvate");
  }

  async function removeResource(interaction: Interaction, responder: EphemeralResponder, guild: Guild): Promise<unknown> {
    const rawType = (optionsOf(interaction, "protected-resource").textIfGiven("type") ?? "").trim();
    if (rawType && !isProtectedResourceType(rawType)) {
      return responder.reply({ content: tr`Alege \`type\`: channel, category sau role.`, flags: MessageFlags.Ephemeral });
    }
    const targetId = (optionsOf(interaction, "protected-resource").textIfGiven("target") ?? "").trim();
    if (!/^\d{17,20}$/.test(targetId)) {
      return responder.reply({ content: tr`\`target\` trebuie sa fie ID-ul resursei, adica 17-20 de cifre.`, flags: MessageFlags.Ephemeral });
    }
    let record: Awaited<ReturnType<typeof repository.read>>;
    try {
      record = await repository.read(guild.id, targetId);
    } catch (error: unknown) {
      throw commandFailure(error, tr`Starea resursei \`${targetId}\` nu a putut fi citita, deci accesul restrictionat preventiv nu poate fi restaurat acum. Resursa ramane protejata; incearca din nou.`);
    }
    if (record && rawType && record.type !== rawType) {
      return responder.reply({ content: tr`Resursa \`${targetId}\` este protejata ca \`${record.type}\`, nu \`${rawType}\`.`, flags: MessageFlags.Ephemeral });
    }
    const saved = record?.preventionTargets ?? [];
    const restored = await undoPrevention(guild, targetId, saved);
    const removed = await repository.remove(guild.id, targetId);
    const restoredNote = restored > 0
      ? tr` Accesul Manage Channels restrictionat preventiv a fost restaurat pentru ${restored} tinte.`
      : "";
    const missingNote = restored < saved.length
      ? tr` Atentie: pentru ${saved.length - restored} din ${saved.length} tinte accesul NU a putut fi restaurat; verifica manual permisiunea Manage Channels pentru: ${saved.map(entry => entry.id).join(", ").slice(0, 900)}.`
      : "";
    const restoreNote = `${restoredNote}${missingNote}`;
    return responder.reply({
      content: removed
        ? tr`Resursa \`${targetId}\` nu mai este protejata. Resursa in sine nu a fost stearsa.${restoreNote}`
        : tr`Resursa \`${targetId}\` nu era protejata.`,
      flags: MessageFlags.Ephemeral
    });
  }

  async function handle(interaction: Interaction): Promise<unknown> {
    const guild = interaction.guild;
    const actorId = interaction.user?.id;
    if (!guild || !actorId) {
      return interaction.reply({ content: tr`Comanda este disponibila doar pe server.`, flags: MessageFlags.Ephemeral });
    }
    if (!(await isGuildOwnerOrGlobalCode(interaction))) {
      return interaction.reply({ content: tr`Doar proprietarul serverului poate administra resursele protejate.`, flags: MessageFlags.Ephemeral });
    }

    const responder = await deferEphemeralResponder(interaction);
    const action = optionsOf(interaction, "protected-resource").text("action");
    if (action === "add") return addResource(interaction, responder, guild, actorId);
    if (action === "remove") return removeResource(interaction, responder, guild);

    const records = await repository.list(guild.id);
    return sendTextPages(
      responder,
      protectedResourceLines(records),
      tr`Nicio resursa protejata. Adauga una cu \`/protected-resource action:add type:<channel|category|role> target:<id>\`.`,
      true
    );
  }

  return {
    canHandle: (interaction: unknown): boolean => isProtectedResourceInteraction(interaction),
    handle
  };
}

export default { buildCommandHandler };

export const PROTECTED_RESOURCE_HANDLER_KEYS = ["ProtectedResourceModel", "logger"] as const;

export type ProtectedResourceKeysProof = Proven<ExactKeys<Parameters<typeof buildCommandHandler>[0], typeof PROTECTED_RESOURCE_HANDLER_KEYS>>;
