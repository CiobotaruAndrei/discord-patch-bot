"use strict";

import type { LoggerFunction } from "../../../shared/logging.js";
import { isCommand, readInteractionSource } from "../../command-routing/commandMatch.js";
import type {
  AutocompleteResponder,
  FocusedOptionReader,
  InteractionGuildRef,
  OptionalSubcommandOption,
  StringOption,
  SubcommandGroupOption
} from "../../command-routing/discordInteractionPorts.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { createAutocompleteChoiceBuilders, MAX_AUTOCOMPLETE_INPUT_LEN, MAX_AUTOCOMPLETE_CHOICES, type AutocompleteChoice, type AutocompleteGame, type GuildSettingsLite, type StoredValueKind } from "./autocompleteChoiceBuilders.js";

import { errorMessage, errorDetail } from "../../../shared/errors.js";
import { buildGameChoices } from "./gameAutocompleteChoices.js";
import { buildCommandHelpChoices } from "../../command-help/commandHelpCatalog.js";
import { buildSettableAdminScopeChoices } from "../../admin-access/adminSettableScopeCatalog.js";
import { contestableServerChoices } from "../../moderation/contestableSanctions.js";
import { createModerationCaseRepository, type ModerationCaseModelLike } from "../../moderation/moderationCaseRepository.js";
import { createPersonalPriceAlertRepository, type PersonalPriceAlertModelLike } from "../../personal-alerts/personalPriceAlertRepository.js";
import { NOTIFICATION_TEMPLATE_SPECS } from "../../notification-templates/templateCatalog.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";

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
  logger: LoggerFunction;
  getGuildSettings: (guildId: string) => Promise<GuildSettingsLite | null>;
  ModerationCaseModel: ModerationCaseModelLike;
  PersonalPriceAlertModel: PersonalPriceAlertModelLike;
};

type AutocompleteContext = AutocompleteDeclaredKeysDeps;

function storedValueKind(interaction: DiscordInteraction, option: string | undefined): StoredValueKind | null {
  if (option === "alias") return isCommand(interaction, "game-alias remove") ? "game-alias" : null;
  if (option !== "game") return null;
  if (isCommand(interaction, "future-release delete")) return "future-release";
  return isCommand(interaction, "watchlist-game delete", "delete watchlist-game") ? "watchlist-game" : null;
}

function createAutocompleteHandler(deps: AutocompleteDeclaredKeysDeps) {
  const { logger, getGuildSettings } = deps;
  const cases = createModerationCaseRepository(deps.ModerationCaseModel);
  const personalAlerts = createPersonalPriceAlertRepository(deps.PersonalPriceAlertModel);
  const builders = createAutocompleteChoiceBuilders({ logger, getGuildSettings });

  function acceptsGameOption(interaction: DiscordInteraction, optionName: string | undefined): boolean {
    if (optionName === "joc") return true;
    return optionName === "game" && isCommand(interaction, "deal-score", "player-count", "review-trend", "system");
  }

  async function handleAutocomplete(interaction: DiscordInteraction, games: readonly AutocompleteGame[]): Promise<unknown> {
    try {
      const focused = interaction.options.getFocused(true);
      if (!focused) {
        return interaction.respond([]).catch(() => null);
      }
      if (isCommand(interaction, "help") && focused.name === "command") {
        return interaction.respond(buildCommandHelpChoices(focused.value)).catch(() => null);
      }
      if (isCommand(interaction, "snooze", "unsnooze") && focused.name === "command") {
        return interaction.respond(buildCommandHelpChoices(focused.value, { excludeCommands: ["/snooze", "/unsnooze"] })).catch(() => null);
      }
      if (isCommand(interaction, "set admin-command-access", "delete admin-command-access") && focused.name === "command") {
        return interaction.respond(buildSettableAdminScopeChoices(focused.value)).catch(() => null);
      }
      if (isCommand(interaction, "contest") && focused.name === "server") {
        return interaction.respond(await contestableServerChoices(cases, interaction.user?.id ?? "", String(focused.value ?? ""))).catch(() => null);
      }
      if (isCommand(interaction, "personal-price-alert remove")) {
        const input = String(focused.value ?? "").toLowerCase();
        const mine = await personalAlerts.ofUser(interaction.user?.id ?? "");
        return interaction.respond(mine
          .filter(alert => alert.gameName.toLowerCase().includes(input))
          .map(alert => ({ name: alert.gameName.slice(0, 100), value: alert.gameKey }))
          .slice(0, MAX_AUTOCOMPLETE_CHOICES)).catch(() => null);
      }
      if (isCommand(interaction, "youtube") && focused.name === "canal") {
        return interaction.respond(await builders.buildYouTubeChannelChoices(
          interaction,
          focused.value,
          false
        )).catch(() => null);
      }
      if (isCommand(interaction, "template", "notification preview") && focused.name === "command") {
        const input = String(focused.value || "").toLocaleLowerCase("ro-RO");
        const choices = NOTIFICATION_TEMPLATE_SPECS
          .filter(spec => !input || spec.command.toLocaleLowerCase("ro-RO").includes(input))
          .map(spec => ({ name: spec.command, value: spec.command }))
          .slice(0, MAX_AUTOCOMPLETE_CHOICES);
        return interaction.respond(choices).catch(() => null);
      }
      if (isCommand(interaction, "youtube remove channel-route") && focused.name === "discord") {
        return interaction.respond(await builders.buildYouTubeRouteChoices(interaction, focused.value)).catch(() => null);
      }
      if (isCommand(interaction, "youtube remove title-filter") && focused.name === "word") {
        return interaction.respond(await builders.buildYouTubeTitleWordChoices(interaction, focused.value)).catch(() => null);
      }
      const stored = storedValueKind(interaction, focused.name);
      if (stored) {
        return interaction.respond(await builders.buildStoredValueChoices(interaction, stored, focused.value, games)).catch(() => null);
      }
      if (!acceptsGameOption(interaction, focused.name)) {
        return interaction.respond([]).catch(() => null);
      }
      const input = String(focused.value || "").trim().substring(0, MAX_AUTOCOMPLETE_INPUT_LEN);
      const useNameAsValue = isCommand(interaction, "dlc", "deal-score", "player-count", "price-check", "review-trend", "system", "latest pret",
        "game crossplay", "game platforms", "game co-op", "game size");

      let pool = games;
      if (isCommand(interaction, "set remove games", "remove watchlist")) {
        pool = await builders.buildSetGamesRemovePool(interaction, games);
      }
      if (isCommand(interaction, "remove price-alert")) {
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
  return readInteractionSource(interaction).kind === "autocomplete";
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
