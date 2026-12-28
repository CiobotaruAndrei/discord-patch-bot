"use strict";
import { createInteractionErrorPayload } from "./interactionErrorPayload.js";

import { matchesCommand } from "../command-registry/commandMatch.js";
import type {
  AlwaysReplies,
  ChatInputInteraction,
  PartialInteractionGuildRef,
  StringOption
} from "./discordInteractionPorts.js";
import { clearCommandSnooze, setCommandSnooze } from "../guild-config/guildConfigRepository.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";

import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import { errorDetail } from "../../shared/errors.js";
import {
  commandCanBeSnoozed,
  commandPathToSnoozeKey,
  displayCommandPath,
  parseSnoozeDuration,
  previousSnoozeKeys
} from "../command-snooze/commandSnoozeState.js";
import { findCommandHelpEntry } from "../command-help/commandHelpCatalog.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { tr } from "../../shared/language/botLanguage.js";

type InteractionPayload = string | { content: string; flags?: number };
type MongoWriteResult = WriteCounts;
type SnoozeSetUpdate = { $set: Record<string, Date>; $unset?: Record<string, string> };
type SnoozeUnsetUpdate = { $unset: Record<string, string> };
type SnoozeUpdate = SnoozeSetUpdate | SnoozeUnsetUpdate;
type Logger = (level: string, context: string, message: string, meta?: unknown) => void;

type DiscordInteraction = ChatInputInteraction<StringOption, PartialInteractionGuildRef, InteractionPayload> & AlwaysReplies<InteractionPayload>;


type SnoozeInteractionDeps = {
  GuildModel: {
    updateOne(filter: Record<string, string>, update: SnoozeUpdate, options?: { upsert: boolean }): Promise<MongoWriteResult>;
  };
  safeDefer: (interaction: DiscordInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: DiscordInteraction, payload: InteractionPayload) => Promise<unknown>;
  MessageFlags: { Ephemeral: number };
};

type SnoozeContext = SnoozeInteractionDeps & {
  logger?: Logger;
};

function commandError(message: string, MessageFlags: { Ephemeral: number }): InteractionPayload {
  return { content: tr`Eroare: ${message}`, flags: MessageFlags.Ephemeral };
}

function resolveCatalogCommand(raw: string): string | null {
  const entry = findCommandHelpEntry(raw);
  return entry ? entry.command : null;
}

function formatDiscordTimestamp(date: Date): string {
  return `<t:${Math.floor(date.getTime() / 1000)}:R>`;
}

function createSnoozeInteractionHandler(deps: SnoozeInteractionDeps) {
  const { GuildModel, safeDefer, safeEdit, MessageFlags } = deps;

  async function handleSnoozeInteraction(interaction: DiscordInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) {
      return interaction.reply(commandError(tr`comanda merge doar pe un server.`, MessageFlags));
    }

    const requested = String(interaction.options.getString("command", true) || "").trim();
    const catalogCommand = resolveCatalogCommand(requested);
    if (!catalogCommand) {
      return interaction.reply(commandError(tr`alege o comanda existenta din autocomplete.`, MessageFlags));
    }
    if (!commandCanBeSnoozed(catalogCommand)) {
      return interaction.reply(commandError(tr`nu poti pune pe pauza comenzile de snooze sau unsnooze.`, MessageFlags));
    }

    const commandLabel = displayCommandPath(catalogCommand);
    const key = commandPathToSnoozeKey(catalogCommand);
    const previousKeys = previousSnoozeKeys(catalogCommand);

    if (interaction.commandName === "unsnooze") {
      await safeDefer(interaction, true);
      const wasSnoozed = await clearCommandSnooze(GuildModel, guildId, [key, ...previousKeys]);
      return safeEdit(interaction, wasSnoozed
        ? tr`OK: ${commandLabel} nu mai este in pauza.`
        : tr`${commandLabel} nu era in pauza, deci nu era nimic de scos.`);
    }

    const duration = parseSnoozeDuration(String(interaction.options.getString("durata", true) || ""));
    if (!duration.ok) {
      return interaction.reply(commandError(duration.message, MessageFlags));
    }

    await safeDefer(interaction, true);
    await setCommandSnooze(GuildModel, guildId, key, duration.until, previousKeys);
    return safeEdit(interaction, tr`OK: ${commandLabel} este in pauza pana ${formatDiscordTimestamp(duration.until)}.`);
  }

  return { handleSnoozeInteraction };
}

function isSnoozeCommand(interaction: unknown): boolean {
  return matchesCommand(interaction, { commandNames: ["snooze", "unsnooze"] });
}


function buildSnoozeCommandHandler(target: SnoozeContext) {
  const handlers = createSnoozeInteractionHandler({
    GuildModel: target.GuildModel,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    MessageFlags: target.MessageFlags
  });

  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isSnoozeCommand(interaction),
    handle: async (interaction) => {
      const di = interaction;
      try {
        return await handlers.handleSnoozeInteraction(di);
      } catch (err: unknown) {
        target.logger?.("ERROR", "SNOOZE_INTERACTION", "Eroare in handler-ul /snooze", errorDetail(err));
        const payload = createInteractionErrorPayload(target.MessageFlags);
        try {
          if ((di.deferred || di.replied) && typeof di.followUp === "function") {
            await di.followUp(payload);
          } else {
            await di.reply(payload);
          }
        } catch {
        }
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

export default {
  createSnoozeInteractionHandler,
  buildCommandHandler: buildSnoozeCommandHandler
};

export const SNOOZE_HANDLER_KEYS = [
  "GuildModel",
  "MessageFlags",
  "logger",
  "safeDefer",
  "safeEdit"
] as const;

export type SnoozeKeysProof = Proven<ExactKeys<Parameters<typeof buildSnoozeCommandHandler>[0], typeof SNOOZE_HANDLER_KEYS>>;
