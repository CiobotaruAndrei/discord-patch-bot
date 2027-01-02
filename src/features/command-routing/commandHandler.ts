"use strict";

import type { AutocompleteInteraction, ButtonInteraction, ChatInputCommandInteraction, Interaction } from "discord.js";
import type { GameConfig } from "../../config/configTypes.js";

import type { MaybePromise } from "../../shared/concurrentWork.js";

export type CommandGame = Pick<GameConfig, "key" | "name" | "appId" | "aliases">;

export interface CommandHandler<I = never> {
  canHandle: (interaction: unknown) => boolean;
  handle: (interaction: I, games: readonly CommandGame[]) => MaybePromise<unknown>;
}

export interface InteractionRoute {
  canHandle: (interaction: unknown) => boolean;
  handle: (interaction: Interaction, games: readonly CommandGame[]) => MaybePromise<unknown>;
}

function routeMismatch(): never {
  throw new Error("Interactiunea revendicata de canHandle nu are tipul cerut de handler.");
}

export function chatInputRoute(handler: CommandHandler<ChatInputCommandInteraction>): InteractionRoute {
  return {
    canHandle: interaction => handler.canHandle(interaction),
    handle: (interaction, games) => interaction.isChatInputCommand() ? handler.handle(interaction, games) : routeMismatch()
  };
}

export function chatInputOrButtonRoute(handler: CommandHandler<ChatInputCommandInteraction | ButtonInteraction>): InteractionRoute {
  return {
    canHandle: interaction => handler.canHandle(interaction),
    handle: (interaction, games) => interaction.isChatInputCommand() || interaction.isButton() ? handler.handle(interaction, games) : routeMismatch()
  };
}

export function autocompleteRoute(handler: CommandHandler<AutocompleteInteraction>): InteractionRoute {
  return {
    canHandle: interaction => handler.canHandle(interaction),
    handle: (interaction, games) => interaction.isAutocomplete() ? handler.handle(interaction, games) : routeMismatch()
  };
}

export function anyInteractionRoute(handler: CommandHandler<Interaction>): InteractionRoute {
  return {
    canHandle: interaction => handler.canHandle(interaction),
    handle: (interaction, games) => handler.handle(interaction, games)
  };
}
