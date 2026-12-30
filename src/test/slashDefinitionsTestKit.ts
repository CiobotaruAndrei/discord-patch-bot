import { PermissionsBitField, REST, Routes, SlashCommandBuilder } from "discord.js";
import attachSlashCommands from "../features/command-definitions/slashCommandDefinitions.js";
import type { SlashCommandJson } from "../features/command-definitions/slashDefinitionTools.js";
import { SUPPORTED_CURRENCIES } from "../shared/domain.js";

export function realSlashCommandDefinitions(): SlashCommandJson[] {
  return attachSlashCommands.createSlashCommandDefinitions({
    env: {},
    SlashCommandBuilder,
    PermissionsBitField,
    Routes,
    REST,
    SUPPORTED_CURRENCIES,
    logger: () => undefined
  }).buildSlashCommandDefinitions();
}
