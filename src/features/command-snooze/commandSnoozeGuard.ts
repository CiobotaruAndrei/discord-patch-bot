"use strict";

import { timeNow } from "../../shared/clock.js";
import type { LoggerFunction } from "../../shared/logging.js";
import type { MaybePromise } from "../../shared/concurrentWork.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";

import {
  buildInteractionCommandPath,
  commandCanBeSnoozed,
  displayCommandPath,
  readCommandSnoozeUntil
} from "./commandSnoozeState.js";
import { tr } from "../../shared/language/botLanguage.js";

type InteractionPayload = { content: string; flags: number };
type DiscordInteraction = {
  commandName?: string;
  guild?: { id?: string } | null;
  isChatInputCommand?: () => boolean;
  options?: {
    getSubcommandGroup?(required: false): string | null;
    getSubcommand?(required: false): string | null;
  };
  reply?: (payload: InteractionPayload) => Promise<unknown>;
};
type NextInteractionHandler<I extends DiscordInteraction, G> = (interaction: I, games: readonly G[]) => MaybePromise<unknown>;

type CommandSnoozeGuardDeps = {
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  MessageFlags: { Ephemeral: number };
  logger?: LoggerFunction;
};

function formatDiscordTimestamp(date: Date): string {
  return `<t:${Math.floor(date.getTime() / 1000)}:R>`;
}

function isSnoozeEligibleInteraction(interaction: DiscordInteraction): boolean {
  return interaction?.isChatInputCommand?.() === true
    && Boolean(interaction.guild?.id)
    && commandCanBeSnoozed(interaction.commandName || "");
}

function createCommandSnoozeGuard(deps: CommandSnoozeGuardDeps) {
  async function handleSnoozedCommand<I extends DiscordInteraction, G>(
    interaction: I,
    games: readonly G[],
    next?: NextInteractionHandler<I, G>
  ): Promise<unknown> {
    if (!isSnoozeEligibleInteraction(interaction)) {
      if (typeof next === "function") return next(interaction, games);
      return undefined;
    }

    const guildId = String(interaction.guild?.id || "");
    const commandPath = buildInteractionCommandPath(interaction);
    const guild = await deps.getGuildSettings(guildId).catch((err) => {
      deps.logger?.("WARN", "COMMAND_SNOOZE", "Nu am putut citi starea de snooze", err);
      return null;
    });
    const until = readCommandSnoozeUntil(guild?.commandSnoozes, commandPath);
    if (!until || until.getTime() <= timeNow()) {
      if (typeof next === "function") return next(interaction, games);
      return undefined;
    }

    await interaction.reply?.({
      content: tr`Comanda ${displayCommandPath(commandPath)} este in pauza pana ${formatDiscordTimestamp(until)}. Un admin o poate reporni cu /unsnooze.`,
      flags: deps.MessageFlags.Ephemeral
    }).catch(() => null);
    return undefined;
  }

  return { handleSnoozedCommand };
}

const commandSnoozeGuardModule = {
  createCommandSnoozeGuard,
  isSnoozeEligibleInteraction
};

export default commandSnoozeGuardModule;
