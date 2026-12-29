"use strict";
import type { CommandLogEnd } from "../../command-presentation/presentationContracts.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { matchesGuildCommand } from "../../command-routing/commandMatch.js";
import { createInteractionErrorPayload } from "../../command-routing/interactionErrorPayload.js";

import type {
  AlwaysReplies,
  BaseChatInputInteraction,
  PartialInteractionGuildRef
} from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import type { CurrencyCode } from "../../../shared/currencyTypes.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { GuildSettings } from "../guildSettingsTypes.js";
import { buildConfigEmbed, type ConfigEmbed } from "./configView.js";

import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { errorDetail } from "../../../shared/errors.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { tr } from "../../../shared/language/botLanguage.js";

type DiscordInteraction = BaseChatInputInteraction<PartialInteractionGuildRef, InteractionPayload> & AlwaysReplies<InteractionPayload>;
type InteractionPayload = string | { content?: string; embeds?: ConfigEmbed[]; flags?: number };

interface ConfigHandlerDeps {
  logger: LoggerFunction;
  enforceCooldown: (interaction: DiscordInteraction, command: string) => Promise<boolean>;
  startCommandLog: (interaction: DiscordInteraction, command: string, extra?: Record<string, unknown>) => CommandLogEnd;
  safeDefer: (interaction: DiscordInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: DiscordInteraction, payload: InteractionPayload) => Promise<unknown>;
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  DEFAULT_CURRENCY: CurrencyCode;
  MessageFlags: { Ephemeral: number };
}

type ConfigContext = ConfigHandlerDeps;

function createConfigInteractionHandler(deps: ConfigHandlerDeps) {
  const { enforceCooldown, startCommandLog, safeDefer, safeEdit, getGuildSettings, DEFAULT_CURRENCY, MessageFlags } = deps;

  async function handleConfigInteraction(interaction: DiscordInteraction, games: readonly GameConfig[]): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) {
      return interaction.reply({ content: tr`Eroare: comanda /config merge doar pe un server.`, flags: MessageFlags.Ephemeral });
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
  const handlers = createConfigInteractionHandler({
    logger: target.logger,
    enforceCooldown: target.enforceCooldown,
    startCommandLog: target.startCommandLog,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    getGuildSettings: target.getGuildSettings,
    DEFAULT_CURRENCY: target.DEFAULT_CURRENCY,
    MessageFlags: target.MessageFlags
  });
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isConfigCommand(interaction),
    handle: async (interaction, games) => {
      const di = interaction;
      try {
        return await handlers.handleConfigInteraction(di, games);
      } catch (err: unknown) {
        target.logger?.("ERROR", "CONFIG_INTERACTION", "Eroare in handler-ul /config", errorDetail(err));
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
    }
  };
  return { handlers, ...command };
}

export default {
  buildCommandHandler: buildConfigCommandHandler,
  createConfigInteractionHandler
};

export const CONFIGURATION_HANDLER_KEYS = [
  "DEFAULT_CURRENCY",
  "MessageFlags",
  "enforceCooldown",
  "getGuildSettings",
  "logger",
  "safeDefer",
  "safeEdit",
  "startCommandLog"
] as const;

export type ConfigurationKeysProof = Proven<ExactKeys<Parameters<typeof buildConfigCommandHandler>[0], typeof CONFIGURATION_HANDLER_KEYS>>;
