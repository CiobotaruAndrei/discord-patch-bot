"use strict";

import { isRecord, memberOf, textOf, textOrNull } from "../../shared/unknownValues.js";
import type { CommandName, CommandPrefix, SubcommandOf } from "../command-catalog/commandPaths.js";

export interface InteractionSource {
  kind: "command" | "button" | "autocomplete" | "other";
  customId: string;
  inGuild: boolean;
}

function callMethod(target: object, name: string, ...args: readonly unknown[]): unknown {
  const method = Reflect.get(target, name);
  if (typeof method !== "function") return undefined;
  try {
    return method.call(target, ...args);
  } catch {
    return undefined;
  }
}

function kindOf(interaction: object): InteractionSource["kind"] {
  if (callMethod(interaction, "isChatInputCommand") === true) return "command";
  if (callMethod(interaction, "isButton") === true) return "button";
  return callMethod(interaction, "isAutocomplete") === true ? "autocomplete" : "other";
}

export function readInteractionSource(interaction: unknown): InteractionSource {
  const source = isRecord(interaction) ? interaction : {};
  return { kind: kindOf(source), customId: textOf(source.customId), inGuild: Boolean(source.guild) };
}

function optionText(interaction: unknown, method: "getSubcommand" | "getSubcommandGroup"): string | null {
  return isRecord(interaction) && isRecord(interaction.options) ? textOrNull(callMethod(interaction.options, method, false)) : null;
}

export function receivedSubcommand(interaction: unknown): string {
  return optionText(interaction, "getSubcommand") ?? "";
}

export function receivedCommandPath(interaction: unknown): string {
  return [isRecord(interaction) ? textOf(interaction.commandName) : "", optionText(interaction, "getSubcommandGroup"), receivedSubcommand(interaction)]
    .filter(word => word)
    .join(" ");
}

export function isCommand(interaction: unknown, ...prefixes: readonly CommandPrefix[]): boolean {
  const received = receivedCommandPath(interaction);
  return prefixes.some(prefix => received === prefix || received.startsWith(`${prefix} `));
}

export function subcommandOf<Name extends CommandName, const Known extends SubcommandOf<Name>>(
  interaction: unknown,
  name: Name,
  known: readonly Known[]
): Known | null {
  return isCommand(interaction, name) ? memberOf(known, receivedSubcommand(interaction)) : null;
}

export function matchesCommandAnywhere(interaction: unknown, ...prefixes: readonly CommandPrefix[]): boolean {
  return readInteractionSource(interaction).kind === "command" && isCommand(interaction, ...prefixes);
}

export function matchesGuildCommand(interaction: unknown, ...prefixes: readonly CommandPrefix[]): boolean {
  return readInteractionSource(interaction).inGuild && matchesCommandAnywhere(interaction, ...prefixes);
}
