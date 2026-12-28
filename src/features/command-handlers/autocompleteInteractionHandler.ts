"use strict";

import { readCommandRoute } from "../command-registry/commandMatch.js";
import type {
  AutocompleteResponder,
  FocusedOptionReader,
  InteractionGuildRef,
  OptionalSubcommandOption,
  StringOption,
  SubcommandGroupOption
} from "./discordInteractionPorts.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import {
  createAutocompleteChoiceBuilders,
  MAX_AUTOCOMPLETE_INPUT_LEN,
  MAX_AUTOCOMPLETE_CHOICES,
  type AutocompleteChoice,
  type AutocompleteGame,
  type GuildSettingsLite,
  type Logger,
  type StoredValueKind
} from "./autocompleteChoiceBuilders.js";

import { errorMessage, errorDetail } from "../../shared/errors.js";
import { buildGameChoices } from "./gameAutocompleteChoices.js";
import { buildCommandHelpChoices } from "../command-help/commandHelpCatalog.js";
import { buildSettableAdminScopeChoices } from "../command-security/admin-access/adminSettableScopeCatalog.js";
import { contestableServerChoices } from "../moderation/contestableSanctions.js";
import { createModerationCaseRepository, type ModerationCaseModelLike } from "../moderation/moderationCaseRepository.js";
import { createPersonalPriceAlertRepository, type PersonalPriceAlertModelLike } from "../personal-alerts/personalPriceAlertRepository.js";
import { NOTIFICATION_TEMPLATE_SPECS } from "../notifications/templateCatalog.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";

type FocusedOption = { name?: string; value?: unknown };
type DiscordInteraction = {
  commandName?: string;
  guild?: InteractionGuildRef | null;
  user?: { id: string } | null;
  isAutocomplete?: () => boolean;
  isChatInputCommand?: () => boolean;
  options: FocusedOptionReader<FocusedOption> & OptionalSubcommandOption & SubcommandGroupOption & StringOption;
} & AutocompleteResponder<AutocompleteChoice>;

type AutocompleteDeclaredKeysDeps = {
  logger: Logger;
  getGuildSettings: (guildId: string) => Promise<GuildSettingsLite | null>;
  ModerationCaseModel: ModerationCaseModelLike;
  PersonalPriceAlertModel: PersonalPriceAlertModelLike;
};

type AutocompleteContext = AutocompleteDeclaredKeysDeps;

function storedValueKind(command: string | undefined, subcommand: string | null, option: string | undefined): StoredValueKind | null {
  if (command === "game-alias" && subcommand === "remove" && option === "alias") return "game-alias";
  if (command === "future-release" && subcommand === "delete" && option === "game") return "future-release";
  if (command === "watchlist-game" && subcommand === "delete" && option === "game") return "watchlist-game";
  if (command === "delete" && subcommand === "watchlist-game" && option === "game") return "watchlist-game";
  return null;
}

function createAutocompleteHandler(deps: AutocompleteDeclaredKeysDeps) {
  const { logger, getGuildSettings } = deps;
  const cases = createModerationCaseRepository(deps.ModerationCaseModel);
  const personalAlerts = createPersonalPriceAlertRepository(deps.PersonalPriceAlertModel);
  const builders = createAutocompleteChoiceBuilders({ logger, getGuildSettings });

  const gameInfoAutocompleteCommands = new Set(["review-trend", "crossplay", "platforms", "co-op", "game-size"]);

  function acceptsGameOption(commandName: string | undefined, group: string | null, subcommand: string | null, optionName: string | undefined): boolean {
    if (optionName === "joc") return true;
    if (optionName !== "game") return false;
    if (commandName === "deal-score" || commandName === "player-count") return true;
    if (commandName && gameInfoAutocompleteCommands.has(commandName) && subcommand === "game" && group === null) return true;
    if (commandName === "system" && group === "requirements" && subcommand === "game") return true;
    return commandName === "sources" && subcommand === "refresh";
  }

  async function handleAutocomplete(interaction: DiscordInteraction, games: readonly AutocompleteGame[]): Promise<unknown> {
    try {
      const focused = interaction.options.getFocused(true);
      if (!focused) {
        return interaction.respond([]).catch(() => null);
      }
      const cmd = interaction.commandName;
      const sub = interaction.options.getSubcommand(false);
      const group = interaction.options.getSubcommandGroup(false);
      if (cmd === "help" && focused.name === "command") {
        return interaction.respond(buildCommandHelpChoices(focused.value)).catch(() => null);
      }
      if ((cmd === "snooze" || cmd === "unsnooze") && focused.name === "command") {
        return interaction.respond(buildCommandHelpChoices(focused.value, { excludeCommands: ["/snooze", "/unsnooze"] })).catch(() => null);
      }
      if ((cmd === "set" || cmd === "delete" || cmd === "admin-command-access") && focused.name === "command") {
        return interaction.respond(buildSettableAdminScopeChoices(focused.value)).catch(() => null);
      }
      if (cmd === "contest" && focused.name === "server") {
        return interaction.respond(await contestableServerChoices(cases, interaction.user?.id ?? "", String(focused.value ?? ""))).catch(() => null);
      }
      if (cmd === "personal-price-alert" && sub === "remove") {
        const input = String(focused.value ?? "").toLowerCase();
        const mine = await personalAlerts.ofUser(interaction.user?.id ?? "");
        return interaction.respond(mine
          .filter(alert => alert.gameName.toLowerCase().includes(input))
          .map(alert => ({ name: alert.gameName.slice(0, 100), value: alert.gameKey }))
          .slice(0, MAX_AUTOCOMPLETE_CHOICES)).catch(() => null);
      }
      if (cmd === "youtube" && focused.name === "canal") {
        return interaction.respond(await builders.buildYouTubeChannelChoices(
          interaction,
          focused.value,
          false
        )).catch(() => null);
      }
      if ((cmd === "template" || (cmd === "notification" && sub === "preview")) && focused.name === "command") {
        const input = String(focused.value || "").toLocaleLowerCase("ro-RO");
        const choices = NOTIFICATION_TEMPLATE_SPECS
          .filter(spec => !input || spec.command.toLocaleLowerCase("ro-RO").includes(input))
          .map(spec => ({ name: spec.command, value: spec.command }))
          .slice(0, MAX_AUTOCOMPLETE_CHOICES);
        return interaction.respond(choices).catch(() => null);
      }
      if (cmd === "youtube" && group === "remove" && sub === "channel-route" && focused.name === "discord") {
        return interaction.respond(await builders.buildYouTubeRouteChoices(interaction, focused.value)).catch(() => null);
      }
      if (cmd === "youtube" && group === "remove" && sub === "title-filter" && focused.name === "word") {
        return interaction.respond(await builders.buildYouTubeTitleWordChoices(interaction, focused.value)).catch(() => null);
      }
      const stored = storedValueKind(cmd, sub, focused.name);
      if (stored) {
        return interaction.respond(await builders.buildStoredValueChoices(interaction, stored, focused.value, games)).catch(() => null);
      }
      if (!acceptsGameOption(cmd, group, sub, focused.name)) {
        return interaction.respond([]).catch(() => null);
      }
      const input = String(focused.value || "").trim().substring(0, MAX_AUTOCOMPLETE_INPUT_LEN);
      const useNameAsValue = (cmd === "dlc")
        || (cmd === "deal-score")
        || (cmd === "player-count")
        || (cmd === "price-check")
        || (cmd !== undefined && gameInfoAutocompleteCommands.has(cmd))
        || (cmd === "system")
        || (cmd === "latest" && sub === "pret");

      let pool = games;
      if ((cmd === "set" && group === "remove" && sub === "games") || (cmd === "watchlist" && sub === "remove") || (cmd === "remove" && sub === "watchlist")) {
        pool = await builders.buildSetGamesRemovePool(interaction, games);
      }
      if ((cmd === "price-alert" && sub === "remove") || (cmd === "remove" && sub === "price-alert")) {
        pool = await builders.buildPriceAlertRemovePool(interaction, games);
      }

      const choices: AutocompleteChoice[] = buildGameChoices(pool, input, useNameAsValue);
      await interaction.respond(choices).catch(() => null);
    } catch (err: unknown) {
      logger("WARN", "AUTOCOMPLETE", "Eroare in handler", errorMessage(err));
      interaction.respond([]).catch(() => null);
    }
  }

  return { handleAutocomplete };
}

function isAutocompleteInteraction(interaction: unknown): boolean {
  return readCommandRoute(interaction).kind === "autocomplete";
}

function buildAutocompleteCommandHandler(target: AutocompleteContext) {
  const handlers = createAutocompleteHandler({
    logger: target.logger,
    getGuildSettings: target.getGuildSettings,
    ModerationCaseModel: target.ModerationCaseModel,
    PersonalPriceAlertModel: target.PersonalPriceAlertModel
  });
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isAutocompleteInteraction(interaction),
    handle: async (interaction, games) => {
      const di = interaction;
      try {
        return await handlers.handleAutocomplete(di, games);
      } catch (err: unknown) {
        target.logger?.("ERROR", "AUTOCOMPLETE", "Eroare top-level in handler-ul autocomplete", errorDetail(err));

        try { await di.respond([]); } catch {  }
        return undefined;
      }
    }
  };
  return { handlers, ...command };
}

export default { buildCommandHandler: buildAutocompleteCommandHandler };

export const AUTOCOMPLETE_HANDLER_KEYS = [
  "ModerationCaseModel",
  "PersonalPriceAlertModel",
  "getGuildSettings",
  "logger"
] as const;

export type AutocompleteKeysProof = Proven<ExactKeys<Parameters<typeof buildAutocompleteCommandHandler>[0], typeof AUTOCOMPLETE_HANDLER_KEYS>>;
