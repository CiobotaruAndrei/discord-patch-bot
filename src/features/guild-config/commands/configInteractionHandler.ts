"use strict";
import type { CommandCooldown, CommandLog, CommandReplies } from "../../command-presentation/presentationContracts.js";
import type { GuildSettingsReader } from "../guildSettingsTypes.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { matchesGuildCommand } from "../../command-routing/commandMatch.js";

import type {
  AlwaysReplies,
  BaseChatInputInteraction,
  PartialInteractionGuildRef
} from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import type { CurrencyCode } from "../../../shared/currencyTypes.js";
import type { GameConfig } from "../../../config/configTypes.js";
import { buildConfigEmbed, type ConfigEmbed } from "./configView.js";

import { tr } from "../../../shared/language/botLanguage.js";
import { refusal } from "../../../shared/commandReply.js";

type DiscordInteraction = BaseChatInputInteraction<PartialInteractionGuildRef, InteractionPayload> & AlwaysReplies<InteractionPayload>;
type InteractionPayload = string | { content?: string; embeds?: ConfigEmbed[]; flags?: number };

interface ConfigHandlerDeps extends CommandReplies<InteractionPayload>, CommandCooldown, CommandLog, GuildSettingsReader {
  logger: LoggerFunction;
  DEFAULT_CURRENCY: CurrencyCode;
  MessageFlags: { Ephemeral: number };
}

type ConfigContext = ConfigHandlerDeps;

function createConfigInteractionHandler(deps: ConfigHandlerDeps) {
  const { enforceCooldown, startCommandLog, safeDefer, safeEdit, getGuildSettings, DEFAULT_CURRENCY } = deps;

  async function handleConfigInteraction(interaction: DiscordInteraction, games: readonly GameConfig[]): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) {
      throw refusal(tr`comanda /config merge doar pe un server.`);
    }
    if (!(await enforceCooldown(interaction, "config"))) return undefined;
    const endLog = startCommandLog(interaction, "config");
    await safeDefer(interaction, true);
    const settings = await getGuildSettings(guildId);
    const embed = buildConfigEmbed(settings, games, DEFAULT_CURRENCY);
    endLog("ok");
    return safeEdit(interaction, { embeds: [embed] });
  }

  return { handleConfigInteraction };
}

function isConfigCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "config");
}

function buildConfigCommandHandler(target: ConfigContext) {
  const handlers = createConfigInteractionHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isConfigCommand(interaction),
    handle: (interaction, games) => handlers.handleConfigInteraction(interaction, games)
  };
  return { handlers, ...command };
}

export default {
  buildCommandHandler: buildConfigCommandHandler,
  createConfigInteractionHandler
};
