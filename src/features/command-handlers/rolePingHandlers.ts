"use strict";
import { matchesGuildCommand, receivedSubcommand } from "../command-registry/commandMatch.js";
import { handledCommandError } from "../admin-access/commandOutcome.js";
import { createInteractionErrorPayload } from "./interactionErrorPayload.js";

import type {
  ChatInputInteraction,
  OptionalSubcommandGroupOption,
  RoleOption,
  SubcommandOption
} from "./discordInteractionPorts.js";
import { clearNotificationRole, saveNotificationRole, type NotificationRoleField } from "../guild-config/guildConfigRepository.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";

import { PermissionFlagsBits } from "discord.js";
import { errorDetail } from "../../shared/errors.js";
import { fieldAt } from "../../shared/discordGuildReading.js";
import { callMethod } from "../../shared/objectMethods.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { type DeferredText, msg, tr, translated } from "../../shared/language/botLanguage.js";


type InteractionPayload = DiscordReplyPayload;
type MongoWriteResult = WriteCounts;
type Logger = (level: string, context: string, message: string, meta?: unknown) => void;
type DiscordRole = { id: string; mentionable?: boolean };

type DiscordInteraction = ChatInputInteraction<SubcommandOption & OptionalSubcommandGroupOption & RoleOption<DiscordRole>>;

type RolePingInteractionDeps = {
  GuildModel: {
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<MongoWriteResult>;
  };
  logger?: Logger;
  safeDefer: (interaction: DiscordInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: DiscordInteraction, payload: InteractionPayload) => Promise<unknown>;
  formatUserError: (err: unknown, fallback: string) => string;
  MessageFlags: { Ephemeral: number };
};

type RolePingContext = RolePingInteractionDeps;

const UNPINGABLE_ROLE_NOTE = msg("Atentie: botul nu poate notifica acest rol. Bifeaza „Allow anyone to @mention this role” in setarile rolului sau da-i botului permisiunea Mention Everyone.");

function roleCannotBePinged(role: DiscordRole, guild: unknown): boolean {
  if (role.mentionable !== false) return false;
  return callMethod(fieldAt(guild, "members", "me", "permissions"), "has", PermissionFlagsBits.MentionEveryone) === false;
}

export function rolePingProblem(role: DiscordRole, guild: unknown): string | null {
  return roleCannotBePinged(role, guild) ? translated(UNPINGABLE_ROLE_NOTE) : null;
}

const KNOWN_ROLE_SUBS: Partial<Record<string, { field: NotificationRoleField; label: DeferredText }>> = {
  updates: { field: "notificationRoleId", label: msg("update-uri") },
  discounts: { field: "discountRoleId", label: msg("reduceri") }
};

function createRolePingInteractionHandlers(deps: RolePingInteractionDeps) {
  const { GuildModel, safeDefer, safeEdit, formatUserError, logger } = deps;

  async function handleSetRole(interaction: DiscordInteraction, sub: string, guildId: string) {
    const knownSub = KNOWN_ROLE_SUBS[sub];
    if (!knownSub) {
      logger?.("WARN", "SET_ROLE", `Subcomanda /set role necunoscuta: ${sub}`);
      return safeEdit(interaction, tr`Eroare: Subcomanda \`/set role ${sub}\` nu este recunoscuta.`);
    }
    const role = interaction.options.getRole("value", false);
    const { field, label } = knownSub;
    try {
      if (role) {
        if (role.id === guildId) {
          return safeEdit(interaction, tr`Eroare: @everyone nu poate fi folosit ca rol pentru ${label}. Alege un rol creat pe server.`);
        }
        await saveNotificationRole(GuildModel, guildId, [field], role.id);
        const saved = tr`OK: Rol pentru ${label}: <@&${role.id}> *(ping doar la prima notificare per ciclu)*`;
        return safeEdit(interaction, roleCannotBePinged(role, interaction.guild) ? `${saved}\n${UNPINGABLE_ROLE_NOTE}` : saved);
      }

      await clearNotificationRole(GuildModel, guildId, field);
      return safeEdit(interaction, tr`OK: Rol pentru ${label} eliminat (fara ping).`);
    } catch (err: unknown) {
      await safeEdit(interaction, formatUserError(err, tr`Eroare la setarea rolului.`));
      return handledCommandError(errorDetail(err));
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
    formatUserError: target.formatUserError,
    MessageFlags: target.MessageFlags
  });

  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isSetRoleCommand(interaction),
    handle: async (interaction) => {
      const di = interaction;
      try {
        return await handlers.handleSetRoleInteraction(di);
      } catch (err: unknown) {
        target.logger?.("ERROR", "ROLE_PING_INTERACTION", "Eroare in handler-ul /set role", errorDetail(err));
        const payload = createInteractionErrorPayload(target.MessageFlags);
        try {
          if ((di.deferred || di.replied) && typeof di.followUp === "function") await di.followUp(payload);
          else if (typeof di.reply === "function") await di.reply(payload);
        } catch {}
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

export default { createRolePingInteractionHandlers, buildCommandHandler: buildRolePingCommandHandler };

export const ROLE_PING_HANDLER_KEYS = [
  "GuildModel",
  "MessageFlags",
  "formatUserError",
  "logger",
  "safeDefer",
  "safeEdit"
] as const;

export type RolePingKeysProof = Proven<ExactKeys<Parameters<typeof buildRolePingCommandHandler>[0], typeof ROLE_PING_HANDLER_KEYS>>;
