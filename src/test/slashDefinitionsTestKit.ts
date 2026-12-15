import { PermissionsBitField, REST, Routes, SlashCommandBuilder } from "discord.js";
import attachSlashCommands from "../features/command-definitions/slashCommandDefinitions.js";
import type { SlashCommandJson } from "../features/command-definitions/slashDefinitionTools.js";
import attachDomain from "../shared/domain.js";

export function realSlashCommandDefinitions(): SlashCommandJson[] {
  return attachSlashCommands.createSlashCommandDefinitions({
    SlashCommandBuilder,
    PermissionsBitField,
    Routes,
    REST,
    SUPPORTED_CURRENCIES: attachDomain.buildFrom({}).SUPPORTED_CURRENCIES,
    logger: () => undefined
  }).buildSlashCommandDefinitions();
}
