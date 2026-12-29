"use strict";
import { matchesGuildCommand } from "../../command-routing/commandMatch.js";
import { createInteractionErrorPayload } from "../../command-routing/interactionErrorPayload.js";

import type {
  AlwaysReplies,
  BaseChatInputInteraction,
  StringOption
} from "../../command-routing/discordInteractionPorts.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";

import { errorDetail } from "../../../shared/errors.js";
import {
  findCommandHelpEntry,
  renderCommandHelpEntry
} from "../commandHelpCatalog.js";
import { buildHelpMenuSections } from "../commandHelpMenu.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { tr } from "../../../shared/language/botLanguage.js";

type DiscordInteraction = BaseChatInputInteraction & AlwaysReplies & { options?: StringOption };

export type HelpEmbed = object;

type EmbedBuilderInstance = {
  setColor(color: number): EmbedBuilderInstance;
  setTitle(title: string): EmbedBuilderInstance;
  setDescription(desc: string): EmbedBuilderInstance;
  addFields(...fields: Array<{ name: string; value: string }>): EmbedBuilderInstance;
};
type EmbedBuilderCtor = new () => EmbedBuilderInstance;

type HelpDeclaredKeysDeps = {
  buildHelpEmbed: () => HelpEmbed;
  MessageFlags?: { Ephemeral: number };
  findCommandHelpEntry?: typeof findCommandHelpEntry;
  renderCommandHelpEntry?: typeof renderCommandHelpEntry;
};

type HelpContext = {
  buildHelpEmbed?: () => HelpEmbed;
  EmbedBuilder?: EmbedBuilderCtor;
  COLORS?: { DARK: number } & Record<string, number>;
  MessageFlags: { Ephemeral: number };
  logger?: LoggerFunction;
};

function buildHelpEmbedFromDeps(EmbedBuilder: EmbedBuilderCtor, COLORS: { DARK: number }) {
  return new EmbedBuilder()
    .setColor(COLORS.DARK)
    .setTitle(tr`Meniul de Ajutor - Big Master`)
    .setDescription(tr`Toate comenzile sunt slash commands. Pentru explicatia unei comenzi foloseste \`/help command:<comanda>\`.`)
    .addFields(...buildHelpMenuSections());
}

function commandHelpPayload(content: string, MessageFlags?: { Ephemeral: number }) {
  if (!MessageFlags) return { content };
  return { content, flags: MessageFlags.Ephemeral };
}

function readRequestedCommand(interaction: DiscordInteraction): string | null {
  const value = interaction.options?.getString("command", false);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function createHelpHandler(deps: HelpDeclaredKeysDeps) {
  async function handleHelpInteraction(interaction: DiscordInteraction) {
    const requestedCommand = readRequestedCommand(interaction);
    if (requestedCommand) {
      const findEntry = deps.findCommandHelpEntry || findCommandHelpEntry;
      const renderEntry = deps.renderCommandHelpEntry || renderCommandHelpEntry;
      const entry = findEntry(requestedCommand);
      if (!entry) {
        return interaction.reply(commandHelpPayload(tr`Eroare: Nu am gasit comanda \`${requestedCommand}\`. Alege o comanda din autocomplete la \`/help command:\`.`, deps.MessageFlags));
      }
      return interaction.reply(commandHelpPayload(renderEntry(entry), deps.MessageFlags));
    }
    return interaction.reply({ embeds: [deps.buildHelpEmbed()] });
  }

  return { handleHelpInteraction };
}

function isHelpCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "help");
}


function resolveHelpEmbedBuilder(target: HelpContext): () => HelpEmbed {
  if (typeof target.buildHelpEmbed === "function") return target.buildHelpEmbed;
  if (!target.EmbedBuilder || !target.COLORS) {
    throw new Error("helpInteractionHandler: needs either buildHelpEmbed or EmbedBuilder plus COLORS");
  }
  const EmbedBuilder = target.EmbedBuilder;
  const COLORS = target.COLORS;
  return () => buildHelpEmbedFromDeps(EmbedBuilder, COLORS);
}

function buildHelpCommandHandler(target: HelpContext): CommandHandler<DiscordInteraction> & { buildHelpEmbed: () => HelpEmbed } {
  const resolvedBuildHelpEmbed = resolveHelpEmbedBuilder(target);
  const handlers = createHelpHandler({ buildHelpEmbed: resolvedBuildHelpEmbed, MessageFlags: target.MessageFlags });
  return {
    canHandle: (interaction: unknown): boolean => isHelpCommand(interaction),
    handle: async (interaction) => {
      const di = interaction;
      try {
        return await handlers.handleHelpInteraction(di);
      } catch (err: unknown) {
        target.logger?.("ERROR", "HELP_INTERACTION", "Eroare in handler-ul /help", errorDetail(err));
        const payload = createInteractionErrorPayload(target.MessageFlags);
        try {
          if ((di.deferred || di.replied) && typeof di.followUp === "function") {
            await di.followUp(payload);
          } else {
            await di.reply(payload);
          }
        } catch {  }
        return handledCommandError(errorDetail(err));
      }
    },
    buildHelpEmbed: resolvedBuildHelpEmbed
  };
}

export default { createHelpHandler, buildCommandHandler: buildHelpCommandHandler };

export const HELP_HANDLER_KEYS = [
  "COLORS",
  "EmbedBuilder",
  "MessageFlags",
  "buildHelpEmbed",
  "logger"
] as const;

export type HelpKeysProof = Proven<ExactKeys<Parameters<typeof buildHelpCommandHandler>[0], typeof HELP_HANDLER_KEYS>>;
