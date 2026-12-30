"use strict";

import { createFailureLog } from "../../../shared/failureLog.js";
import { MessageFlags } from "discord.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { isCommand, matchesGuildCommand } from "../../command-routing/commandMatch.js";
import type {
  ChatInputInteraction,
  IntegerOption,
  PartialInteractionUserRef,
  StringOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import type { DiscordReplyPayload } from "../../../shared/discordReplyPayload.js";
import type { SuggestedCommandEntry } from "../adminRecordsTypes.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { paginateTextLines } from "../../../shared/textPagination.js";
import { evictedSuggestionsNote } from "./suggestionCapacityMessages.js";
import { deleteSuggestedCommand, listSuggestedCommands, saveSuggestedCommand, MAX_SUGGESTED_COMMANDS, type SuggestedCommandModelLike } from "../suggestedCommandsRepository.js";
import { recordBotAuditEntry } from "../auditLogRepository.js";
import { requireGuildAdminAudited } from "../../admin-access/runtimeAdminAudit.js";
import { escapeInlineText, inlineCode, formatUserReference, NO_MENTIONS } from "../../../shared/discordText.js";
import { validateUserText } from "../../../shared/userTextPolicy.js";

import defaultRequireGuildAdminModule from "../../admin-access/adminPermissionGuard.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { notice, refusal, success } from "../../../shared/commandReply.js";
const defaultRequireGuildAdmin: RequireGuildAdmin = defaultRequireGuildAdminModule;

type InteractionPayload = DiscordReplyPayload;
type RequireGuildAdmin = (interaction: DiscordInteraction) => Promise<boolean>;

type DiscordInteraction = ChatInputInteraction<SubcommandOption & StringOption & IntegerOption> & { user?: PartialInteractionUserRef | null };

interface SuggestCommandDeps {
  GuildSuggestedCommandModel: SuggestedCommandModelLike;
  GuildAuditLogModel: Parameters<typeof recordBotAuditEntry>[0];
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: InteractionPayload): Promise<unknown>;
  enforceCooldown(interaction: DiscordInteraction, command: string): Promise<boolean>;
  requireGuildAdmin: RequireGuildAdmin;
  logger: LoggerFunction;
  MessageFlags: { Ephemeral: number };
}

type SuggestCommandContext = Omit<SuggestCommandDeps, "requireGuildAdmin"> & {
  requireGuildAdmin?: RequireGuildAdmin;
};

function normalizeCommandName(value: string): string {
  return value.trim().replace(/^\/+/, "").trim().replace(/\s+/g, " ").toLowerCase().slice(0, 80);
}

export function renderSuggestedCommandLines(entries: SuggestedCommandEntry[]): string[] {
  if (!entries.length) return [tr`Nu exista comenzi sugerate pentru acest server.`];
  return [
    tr`Comenzi sugerate (${entries.length}):`,
    ...entries.map(entry => tr`- ${inlineCode(`/${entry.commandName}`, 81)} propusa de ${formatUserReference(entry.createdBy || "")}: ${escapeInlineText(entry.description, 500)}`)
  ];
}

function createSuggestCommandInteractionHandler(deps: SuggestCommandDeps) {
  const failures = createFailureLog(deps.logger, "SUGGEST_COMMAND");
  const { GuildSuggestedCommandModel, GuildAuditLogModel, safeDefer, safeEdit, enforceCooldown, requireGuildAdmin } = deps;

  async function handleAdd(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    if (!(await enforceCooldown(interaction, "suggest-command:add"))) return undefined;
    let commandName = "";
    let description = "";
    try {
      commandName = normalizeCommandName(validateUserText("suggest-command.name", optionsOf(interaction, "suggest-command", "add suggestion").text("name")));
      description = validateUserText("suggest-command.description", optionsOf(interaction, "suggest-command", "add suggestion").text("description")).slice(0, 500);
    } catch {
      throw refusal(tr`numele si descrierea sugestiei nu pot contine linkuri.`);
    }
    if (!commandName || !description) {
      throw refusal(tr`trebuie sa completezi numele comenzii si ce ar trebui sa faca.`);
    }
    const { record, added, evicted } = await saveSuggestedCommand(GuildSuggestedCommandModel, guildId, {
      commandName,
      description,
      createdBy: interaction.user?.id || ""
    });
    return added
      ? safeEdit(interaction, success(tr`sugestia \`/${record.commandName}\` a fost salvata.${evictedSuggestionsNote(evicted, MAX_SUGGESTED_COMMANDS)}`))
      : safeEdit(interaction, notice(tr`comanda \`/${record.commandName}\` e deja in lista de sugestii a serverului.`));
  }

  async function handleList(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    if (!(await requireGuildAdminAudited(requireGuildAdmin, GuildAuditLogModel, interaction, guildId, "/list suggest-command"))) return undefined;
    const limit = Math.max(1, Math.min(MAX_SUGGESTED_COMMANDS, optionsOf(interaction, "list suggest-command").integerIfGiven("numar") ?? 10));
    const entries = await listSuggestedCommands(GuildSuggestedCommandModel, guildId, limit);
    await recordBotAuditEntry(GuildAuditLogModel, guildId, { userId: interaction.user?.id || "", command: "/list suggest-command", result: "Access granted." }).catch(failures.instead("recordBotAuditEntry", undefined, guildId));
    const pages = paginateTextLines(renderSuggestedCommandLines(entries));
    const first = await safeEdit(interaction, { content: pages[0], allowedMentions: NO_MENTIONS });
    for (const page of pages.slice(1)) {
      if (interaction.followUp) await interaction.followUp({ content: page, flags: MessageFlags.Ephemeral, allowedMentions: NO_MENTIONS });
    }
    return first;
  }

  async function handleDelete(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    if (!(await requireGuildAdminAudited(requireGuildAdmin, GuildAuditLogModel, interaction, guildId, "/delete suggest-command"))) return undefined;
    const commandName = normalizeCommandName(optionsOf(interaction, "delete suggest-command").text("name"));
    if (!commandName) throw refusal(tr`trebuie sa alegi numele comenzii sugerate.`);
    const deleted = await deleteSuggestedCommand(GuildSuggestedCommandModel, GuildAuditLogModel, guildId, commandName, {
      userId: interaction.user?.id || "",
      action: "suggest_command_delete",
      details: commandName
    });
    await recordBotAuditEntry(GuildAuditLogModel, guildId, {
      userId: interaction.user?.id || "",
      command: "/delete suggest-command",
      result: "Access granted.",
      details: deleted ? `stearsa: ${commandName}` : `negasita: ${commandName}`
    }).catch(failures.instead("recordBotAuditEntry", undefined, guildId));
    return deleted
      ? safeEdit(interaction, success(tr`sugestia \`/${commandName}\` a fost stearsa.`))
      : safeEdit(interaction, tr`Nu am gasit sugestia \`/${commandName}\`.`);
  }

  async function handleSuggestCommandInteraction(interaction: DiscordInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    await safeDefer(interaction, true);
    if (isCommand(interaction, "suggest-command", "add suggestion")) return handleAdd(interaction, guildId);
    if (isCommand(interaction, "list suggest-command")) return handleList(interaction, guildId);
    if (isCommand(interaction, "delete suggest-command")) return handleDelete(interaction, guildId);
    throw refusal(tr`ruta pentru sugestii nu este recunoscuta.`);
  }

  return { handleSuggestCommandInteraction };
}

function isSuggestCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "suggest-command", "add suggestion", "list suggest-command", "delete suggest-command");
}

function buildSuggestCommandHandler(target: SuggestCommandContext) {
  const handlers = createSuggestCommandInteractionHandler({
    GuildSuggestedCommandModel: target.GuildSuggestedCommandModel,
    GuildAuditLogModel: target.GuildAuditLogModel,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    enforceCooldown: target.enforceCooldown,
    requireGuildAdmin: target.requireGuildAdmin || defaultRequireGuildAdmin,
    logger: target.logger,
    MessageFlags: target.MessageFlags
  });
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isSuggestCommand(interaction),
    handle: (interaction) => handlers.handleSuggestCommandInteraction(interaction)
  };
  return { handlers, ...command };
}

export default {
  createSuggestCommandInteractionHandler,
  buildCommandHandler: buildSuggestCommandHandler
};

export const SUGGEST_COMMAND_HANDLER_KEYS = [
  "GuildAuditLogModel",
  "GuildSuggestedCommandModel",
  "MessageFlags",
  "enforceCooldown",
  "logger",
  "requireGuildAdmin",
  "safeDefer",
  "safeEdit"
] as const;

export type SuggestCommandKeysProof = Proven<ExactKeys<Parameters<typeof buildSuggestCommandHandler>[0], typeof SUGGEST_COMMAND_HANDLER_KEYS>>;
