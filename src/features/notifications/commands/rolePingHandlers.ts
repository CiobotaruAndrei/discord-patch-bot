"use strict";
import type { LoggerFunction } from "../../../shared/logging.js";
import type { GuildWriteModel } from "../../guild-config/guildDocumentWrites.js";
import { matchesGuildCommand, receivedSubcommand } from "../../command-routing/commandMatch.js";

import type {
  ChatInputInteraction,
  OptionalSubcommandGroupOption,
  RoleOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import { clearNotificationRole, saveNotificationRole, type NotificationRoleField } from "../../guild-config/guildConfigRepository.js";
import type { DiscordReplyPayload } from "../../../shared/discordReplyPayload.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";

import { PermissionFlagsBits } from "discord.js";
import { fieldAt } from "../../../shared/discordGuildReading.js";
import { callMethod } from "../../../shared/objectMethods.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { type DeferredText, msg, tr, translated } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { refusal, success, warning } from "../../../shared/commandReply.js";

type InteractionPayload = DiscordReplyPayload;
type DiscordRole = { id: string; mentionable?: boolean };

type DiscordInteraction = ChatInputInteraction<SubcommandOption & OptionalSubcommandGroupOption & RoleOption<DiscordRole>>;

type RolePingInteractionDeps = {
  GuildModel: GuildWriteModel;
  logger?: LoggerFunction;
  safeDefer: (interaction: DiscordInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: DiscordInteraction, payload: InteractionPayload) => Promise<unknown>;
  MessageFlags: { Ephemeral: number };
};

type RolePingContext = RolePingInteractionDeps;

const UNPINGABLE_ROLE_NOTE = msg("botul nu poate notifica acest rol. Bifeaza „Allow anyone to @mention this role” in setarile rolului sau da-i botului permisiunea Mention Everyone.");

function roleCannotBePinged(role: DiscordRole, guild: unknown): boolean {
  if (role.mentionable !== false) return false;
  return callMethod(fieldAt(guild, "members", "me", "permissions"), "has", PermissionFlagsBits.MentionEveryone) === false;
}

export function rolePingProblem(role: DiscordRole, guild: unknown): string | null {
  return roleCannotBePinged(role, guild) ? warning(translated(UNPINGABLE_ROLE_NOTE)) : null;
}

const KNOWN_ROLE_SUBS: Partial<Record<string, { field: NotificationRoleField; label: DeferredText }>> = {
  updates: { field: "notificationRoleId", label: msg("update-uri") },
  discounts: { field: "discountRoleId", label: msg("reduceri") }
};

function createRolePingInteractionHandlers(deps: RolePingInteractionDeps) {
  const { GuildModel, safeDefer, safeEdit, logger } = deps;

  async function handleSetRole(interaction: DiscordInteraction, sub: string, guildId: string) {
    const knownSub = KNOWN_ROLE_SUBS[sub];
    if (!knownSub) {
      logger?.("WARN", "SET_ROLE", `Subcomanda /set role necunoscuta: ${sub}`);
      throw refusal(tr`Subcomanda \`/set role ${sub}\` nu este recunoscuta.`);
    }
    const role = optionsOf(interaction, "set role updates", "set role discounts").roleIfGiven("value");
    const { field, label } = knownSub;
    try {
      if (role) {
        if (role.id === guildId) {
          throw refusal(tr`@everyone nu poate fi folosit ca rol pentru ${label}. Alege un rol creat pe server.`);
        }
        await saveNotificationRole(GuildModel, guildId, [field], role.id);
        const saved = success(tr`Rol pentru ${label}: <@&${role.id}> *(ping doar la prima notificare per ciclu)*`);
        return safeEdit(interaction, roleCannotBePinged(role, interaction.guild) ? `${saved}\n${UNPINGABLE_ROLE_NOTE}` : saved);
      }

      await clearNotificationRole(GuildModel, guildId, field);
      return safeEdit(interaction, success(tr`Rol pentru ${label} eliminat (fara ping).`));
    } catch (err: unknown) {
      throw commandFailure(err, tr`Eroare la setarea rolului.`);
    }
  }

  async function handleSetRoleInteraction(interaction: DiscordInteraction) {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    const sub = receivedSubcommand(interaction);
    await safeDefer(interaction, true);
    return handleSetRole(interaction, sub, guildId);
  }

  return { handleSetRole, handleSetRoleInteraction };
}

function isSetRoleCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "set role");
}

function buildRolePingCommandHandler(target: RolePingContext) {
  const handlers = createRolePingInteractionHandlers({
    GuildModel: target.GuildModel,
    logger: target.logger,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    MessageFlags: target.MessageFlags
  });

  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isSetRoleCommand(interaction),
    handle: (interaction) => handlers.handleSetRoleInteraction(interaction)
  };
  return { handlers, ...command };
}

export default { createRolePingInteractionHandlers, buildCommandHandler: buildRolePingCommandHandler };

export const ROLE_PING_HANDLER_KEYS = [
  "GuildModel",
  "MessageFlags",
  "logger",
  "safeDefer",
  "safeEdit"
] as const;

export type RolePingKeysProof = Proven<ExactKeys<Parameters<typeof buildRolePingCommandHandler>[0], typeof ROLE_PING_HANDLER_KEYS>>;
