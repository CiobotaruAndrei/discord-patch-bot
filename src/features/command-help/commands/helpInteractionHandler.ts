"use strict";
import { matchesGuildCommand } from "../../command-routing/commandMatch.js";

import type {
  AlwaysReplies,
  BaseChatInputInteraction,
  StringOption
} from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";

import {
  findCommandHelpEntry,
  renderCommandHelpEntry
} from "../commandHelpCatalog.js";
import { buildHelpMenuSections } from "../commandHelpMenu.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { refusal } from "../../../shared/commandReply.js";

type DiscordInteraction = BaseChatInputInteraction & AlwaysReplies & { options?: StringOption };

export type HelpEmbed = object;

type EmbedBuilderInstance = {
  setColor: (color: number) => EmbedBuilderInstance;
  setTitle: (title: string) => EmbedBuilderInstance;
  setDescription: (desc: string) => EmbedBuilderInstance;
  addFields: (...fields: Array<{ name: string; value: string }>) => EmbedBuilderInstance;
};
type EmbedBuilderCtor = new () => EmbedBuilderInstance;

type HelpDeclaredKeysDeps = {
  buildHelpEmbed: () => HelpEmbed;
  MessageFlags: { Ephemeral: number };
};

type HelpContext = {
  EmbedBuilder: EmbedBuilderCtor;
  COLORS: { DARK: number } & Record<string, number>;
  MessageFlags: { Ephemeral: number };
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
  const value = optionsOf(interaction, "help").textIfGiven("command");
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function createHelpHandler(deps: HelpDeclaredKeysDeps) {
  async function handleHelpInteraction(interaction: DiscordInteraction) {
    const requestedCommand = readRequestedCommand(interaction);
    if (requestedCommand) {
      const entry = findCommandHelpEntry(requestedCommand);
      if (!entry) {
        throw refusal(tr`Nu am gasit comanda \`${requestedCommand}\`. Alege o comanda din autocomplete la \`/help command:\`.`);
      }
      return interaction.reply(commandHelpPayload(renderCommandHelpEntry(entry), deps.MessageFlags));
    }
    return interaction.reply({ embeds: [deps.buildHelpEmbed()] });
  }

  return { handleHelpInteraction };
}

function isHelpCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "help");
}

function buildHelpCommandHandler({ EmbedBuilder, COLORS, MessageFlags }: HelpContext): CommandHandler<DiscordInteraction> & { buildHelpEmbed: () => HelpEmbed } {
  const buildHelpEmbed = (): HelpEmbed => buildHelpEmbedFromDeps(EmbedBuilder, COLORS);
  const handlers = createHelpHandler({ buildHelpEmbed, MessageFlags });
  return {
    canHandle: (interaction: unknown): boolean => isHelpCommand(interaction),
    handle: (interaction) => handlers.handleHelpInteraction(interaction),
    buildHelpEmbed
  };
}

export default { createHelpHandler, buildCommandHandler: buildHelpCommandHandler };
