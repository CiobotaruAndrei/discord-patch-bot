"use strict";

import { idIfKnown } from "../../../shared/knownIds.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import type {
  InteractionGuildRef,
  StringOption
} from "../../command-routing/discordInteractionPorts.js";
import { errorMessage } from "../../../shared/errors.js";
import { gameAliasRecord } from "../../guild-config/gameAliasService.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { savedYouTubeChannel } from "../../youtube/commands/followedYouTubeChannel.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { textFrom } from "../../../shared/plainValues.js";

export type AutocompleteGame = { key: string; name: string; aliases?: readonly string[] | undefined } & Record<string, unknown>;
export type AutocompleteChoice = { name: string; value: string };
export type GuildSettingsLite = {
  enabledGames?: string[];
  priceAlerts?: Array<{ gameKey?: string }>;
  youtubeChannels?: Array<{ channelId?: string; channelName?: string }>;
  youtubeChannelRoutes?: Array<{ channelId?: string; discordChannelIds?: string[] }>;
  youtubeTitleIncludeWords?: string[];
  gameAliases?: Map<string, string[]> | Record<string, string[]>;
  futureReleaseGames?: Array<{ gameName?: string }>;
  watchlistGameSuggestions?: Array<{ gameName?: string }>;
};

export type StoredValueKind = "game-alias" | "future-release" | "watchlist-game";

type ChoiceBuilderInteraction = { guild?: InteractionGuildRef | null; options: StringOption };

type AutocompleteChoiceBuilderDeps = {
  logger: LoggerFunction;
  getGuildSettings: (guildId: string) => Promise<GuildSettingsLite | null>;
};

export const MAX_AUTOCOMPLETE_INPUT_LEN = 100;
export const MAX_AUTOCOMPLETE_CHOICES = 25;
export const MAX_CHOICE_NAME_LEN = 100;
export const MAX_CHOICE_VALUE_LEN = 100;

function storedValues(kind: StoredValueKind, settings: GuildSettingsLite | null, gameQuery: string, games: readonly AutocompleteGame[]): string[] {
  if (kind === "future-release") return (settings?.futureReleaseGames ?? []).map(entry => String(entry.gameName ?? ""));
  if (kind === "watchlist-game") return (settings?.watchlistGameSuggestions ?? []).map(entry => String(entry.gameName ?? ""));
  const aliases = gameAliasRecord(settings?.gameAliases);
  const wanted = gameQuery.trim().toLowerCase();
  const game = games.find(entry => entry.key.toLowerCase() === wanted || entry.name.toLowerCase() === wanted);
  return game ? aliases[game.key] ?? [] : [];
}

export function createAutocompleteChoiceBuilders(deps: AutocompleteChoiceBuilderDeps) {
  const { logger, getGuildSettings } = deps;

  async function buildSetGamesRemovePool(interaction: ChoiceBuilderInteraction, games: readonly AutocompleteGame[]): Promise<readonly AutocompleteGame[]> {
    if (!interaction.guild) return games;
    try {
      const guild = await getGuildSettings(interaction.guild.id);
      const enabledGames = guild?.enabledGames;
      const enabled = Array.isArray(enabledGames) ? enabledGames : [];
      if (enabled.length === 0) return games;
      const enabledSet = new Set(enabled);
      const fromConfig = games.filter(g => enabledSet.has(g.key));
      const knownKeys = new Set(fromConfig.map(g => g.key));
      const stalePlaceholders: readonly AutocompleteGame[] = enabled
        .filter((key) => typeof key === "string" && !knownKeys.has(key))
        .map(key => ({ key, name: tr`${key} (cheie stale)`, aliases: [] }));
      return [...fromConfig, ...stalePlaceholders];
    } catch (err: unknown) {
      logger("WARN", "AUTOCOMPLETE", "Nu am putut citi setarile guild-ului", errorMessage(err));
      return games;
    }
  }

  async function buildPriceAlertRemovePool(interaction: ChoiceBuilderInteraction, games: readonly AutocompleteGame[]): Promise<readonly AutocompleteGame[]> {
    if (!interaction.guild) return games;
    try {
      const guild = await getGuildSettings(interaction.guild.id);
      const alertKeys = Array.from(new Set(
        (Array.isArray(guild?.priceAlerts) ? guild.priceAlerts : [])
          .map(alert => idIfKnown(alert.gameKey))
          .filter(key => key !== undefined)
      ));
      if (!alertKeys.length) return [];
      const keys = new Set(alertKeys);
      const configured = games.filter(game => keys.has(game.key));
      const configuredKeys = new Set(configured.map(game => game.key));
      const stale = alertKeys
        .filter(key => !configuredKeys.has(key))
        .map(key => ({ key, name: tr`${key} (cheie indisponibila)`, aliases: [] }));
      return [...configured, ...stale];
    } catch (err: unknown) {
      logger("WARN", "AUTOCOMPLETE", "Nu am putut citi alertele de pret ale guild-ului", errorMessage(err));
      return games;
    }
  }

  async function buildYouTubeChannelChoices(
    interaction: ChoiceBuilderInteraction,
    inputValue: unknown,
    includeAll: boolean
  ): Promise<AutocompleteChoice[]> {
    if (!interaction.guild) return [];
    try {
      const guild = await getGuildSettings(interaction.guild.id);
      const input = textFrom(inputValue).toLowerCase().trim().slice(0, MAX_AUTOCOMPLETE_INPUT_LEN);
      const choices = (guild?.youtubeChannels || [])
        .flatMap(channel => {
          const channelId = idIfKnown(channel.channelId);
          return channelId ? [{ name: String(channel.channelName || channelId).slice(0, MAX_CHOICE_NAME_LEN), value: channelId.slice(0, MAX_CHOICE_VALUE_LEN) }] : [];
        })
        .filter(choice => !input
          || choice.name.toLowerCase().includes(input)
          || choice.value.toLowerCase().includes(input))
        .slice(0, includeAll ? MAX_AUTOCOMPLETE_CHOICES - 1 : MAX_AUTOCOMPLETE_CHOICES);
      return includeAll
        ? [{ name: tr`Toate canalele urmarite`, value: "toate" }, ...choices]
        : choices;
    } catch (err: unknown) {
      logger("WARN", "AUTOCOMPLETE", "Nu am putut citi canalele YouTube ale guild-ului", errorMessage(err));
      return [];
    }
  }

  async function buildYouTubeRouteChoices(interaction: ChoiceBuilderInteraction, inputValue: unknown): Promise<AutocompleteChoice[]> {
    if (!interaction.guild) return [];
    try {
      const guild = await getGuildSettings(interaction.guild.id);
      const typedChannel = optionsOf(interaction, "youtube remove channel-route").textIfGiven("canal") ?? "";
      const youtubeChannelId = savedYouTubeChannel(guild?.youtubeChannels, typedChannel)?.channelId ?? typedChannel;
      const input = textFrom(inputValue).toLowerCase().trim().slice(0, MAX_AUTOCOMPLETE_INPUT_LEN);
      const route = (guild?.youtubeChannelRoutes || []).find(item => item.channelId === youtubeChannelId);
      const routed = (route?.discordChannelIds || [])
        .map(channelId => {
          const channelName = interaction.guild?.channels?.cache?.get(channelId)?.name;
          return { name: (channelName ? `#${channelName}` : tr`Canal inaccesibil (${channelId})`).slice(0, MAX_CHOICE_NAME_LEN), value: channelId };
        })
        .filter(choice => !input || choice.name.toLowerCase().includes(input) || choice.value.includes(input))
        .slice(0, MAX_AUTOCOMPLETE_CHOICES - 1);
      return [{ name: tr`Toate rutele speciale`, value: "toate" }, ...routed];
    } catch (err: unknown) {
      logger("WARN", "AUTOCOMPLETE", "Nu am putut citi rutele YouTube ale guild-ului", errorMessage(err));
      return [];
    }
  }

  async function buildYouTubeTitleWordChoices(interaction: ChoiceBuilderInteraction, inputValue: unknown): Promise<AutocompleteChoice[]> {
    if (!interaction.guild) return [];
    try {
      const guild = await getGuildSettings(interaction.guild.id);
      const input = textFrom(inputValue).toLowerCase().trim().slice(0, MAX_AUTOCOMPLETE_INPUT_LEN);
      return (guild?.youtubeTitleIncludeWords || [])
        .filter(word => !input || word.toLowerCase().includes(input))
        .map(word => ({ name: word.slice(0, MAX_CHOICE_NAME_LEN), value: word.slice(0, MAX_CHOICE_VALUE_LEN) }))
        .slice(0, MAX_AUTOCOMPLETE_CHOICES);
    } catch (err: unknown) {
      logger("WARN", "AUTOCOMPLETE", "Nu am putut citi filtrul de titlu YouTube", errorMessage(err));
      return [];
    }
  }

  async function buildStoredValueChoices(
    interaction: ChoiceBuilderInteraction,
    kind: StoredValueKind,
    inputValue: unknown,
    games: readonly AutocompleteGame[]
  ): Promise<AutocompleteChoice[]> {
    if (!interaction.guild) return [];
    try {
      const settings = await getGuildSettings(interaction.guild.id);
      const input = textFrom(inputValue).toLowerCase().trim().slice(0, MAX_AUTOCOMPLETE_INPUT_LEN);
      const gameQuery = kind === "game-alias" ? optionsOf(interaction, "game-alias remove").textIfGiven("joc") ?? "" : "";
      return [...new Set(storedValues(kind, settings, gameQuery, games))]
        .filter(value => value.length > 0 && value.length <= MAX_CHOICE_VALUE_LEN && value.toLowerCase().includes(input))
        .sort((left, right) => left.localeCompare(right, "ro-RO"))
        .slice(0, MAX_AUTOCOMPLETE_CHOICES)
        .map(value => ({ name: value, value }));
    } catch (err: unknown) {
      logger("WARN", "AUTOCOMPLETE", "Nu am putut citi listele salvate ale guild-ului", errorMessage(err));
      return [];
    }
  }

  return {
    buildStoredValueChoices,
    buildSetGamesRemovePool,
    buildPriceAlertRemovePool,
    buildYouTubeChannelChoices,
    buildYouTubeRouteChoices,
    buildYouTubeTitleWordChoices
  };
}
