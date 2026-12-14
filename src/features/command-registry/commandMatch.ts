"use strict";

import { isRecord, textOf, textOrNull } from "../../shared/unknownValues.js";

export interface CommandDescriptor {
  commandNames: readonly string[];
  requireGuild?: boolean;
  group?: string | null;
  subcommand?: string;
}

export interface CommandRoute {
  kind: "command" | "button" | "autocomplete" | "other";
  commandName: string;
  customId: string;
  inGuild: boolean;
  group: string | null;
  subcommand: string | null;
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

function kindOf(interaction: object): CommandRoute["kind"] {
  if (callMethod(interaction, "isChatInputCommand") === true) return "command";
  if (callMethod(interaction, "isButton") === true) return "button";
  return callMethod(interaction, "isAutocomplete") === true ? "autocomplete" : "other";
}

export function readCommandRoute(interaction: unknown): CommandRoute {
  const source = isRecord(interaction) ? interaction : {};
  const kind = kindOf(source);
  const options = kind === "command" && isRecord(source.options) ? source.options : {};
  return {
    kind,
    commandName: textOf(source.commandName),
    customId: textOf(source.customId),
    inGuild: Boolean(source.guild),
    group: textOrNull(callMethod(options, "getSubcommandGroup", false)),
    subcommand: textOrNull(callMethod(options, "getSubcommand", false))
  };
}

export function readGuildCommand(interaction: unknown): CommandRoute | null {
  const route = readCommandRoute(interaction);
  return route.kind === "command" && route.inGuild ? route : null;
}

export function matchesCommand(interaction: unknown, descriptor: CommandDescriptor): boolean {
  const route = readCommandRoute(interaction);
  if (route.kind !== "command") return false;
  if (descriptor.requireGuild !== false && !route.inGuild) return false;
  if (!descriptor.commandNames.includes(route.commandName)) return false;
  if (descriptor.group !== undefined && route.group !== descriptor.group) return false;
  return descriptor.subcommand === undefined || route.subcommand === descriptor.subcommand;
}
