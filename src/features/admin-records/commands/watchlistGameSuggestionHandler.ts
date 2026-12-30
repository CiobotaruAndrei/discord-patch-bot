"use strict";

import { createFailureLog } from "../../../shared/failureLog.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import { isCommand, matchesGuildCommand, receivedSubcommand } from "../../command-routing/commandMatch.js";
import type {
  ChatInputInteraction,
  IntegerOption,
  PartialInteractionUserRef,
  StringOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import type { DiscordReplyPayload } from "../../../shared/discordReplyPayload.js";
import type { WatchlistGameSuggestionEntry } from "../../guild-config/gameListSettingsTypes.js";
import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { sendPaginatedEdit } from "../../../shared/textPagination.js";
import { evictedSuggestionsNote } from "./suggestionCapacityMessages.js";
import { deleteWatchlistGameSuggestion, listWatchlistGameSuggestions, MAX_WATCHLIST_GAME_SUGGESTIONS, saveWatchlistGameSuggestion } from "../watchlistGameSuggestionsRepository.js";
import { recordBotAuditEntry } from "../auditLogRepository.js";
import { requireGuildAdminAudited } from "../../admin-access/runtimeAdminAudit.js";
import { inlineCode, formatUserReference, NO_MENTIONS } from "../../../shared/discordText.js";

import defaultRequireGuildAdminModule from "../../admin-access/adminPermissionGuard.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { notice, refusal, success } from "../../../shared/commandReply.js";
const defaultRequireGuildAdmin: RequireGuildAdmin = defaultRequireGuildAdminModule;

type InteractionPayload = DiscordReplyPayload;
type RequireGuildAdmin = (interaction: DiscordInteraction) => Promise<boolean>;

type DiscordInteraction = ChatInputInteraction<SubcommandOption & StringOption & IntegerOption> & { user?: PartialInteractionUserRef | null };

interface WatchlistGameSuggestionDeps {
  GuildModel: Parameters<typeof saveWatchlistGameSuggestion>[0];
  GuildAuditLogModel: Parameters<typeof recordBotAuditEntry>[0];
  getGuildSettings(guildId: string): Promise<GuildSettings | null>;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: InteractionPayload): Promise<unknown>;
  enforceCooldown(interaction: DiscordInteraction, command: string): Promise<boolean>;
  requireGuildAdmin: RequireGuildAdmin;
  logger: LoggerFunction;
  MessageFlags: { Ephemeral: number };
}

type WatchlistGameSuggestionContext = Omit<WatchlistGameSuggestionDeps, "requireGuildAdmin"> & {
  requireGuildAdmin?: RequireGuildAdmin;
};

function normalizeGameName(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase().slice(0, 100);
}

function watchlistGameSuggestionLines(entries: WatchlistGameSuggestionEntry[]): string[] {
  if (!entries.length) return [tr`Nu exista jocuri propuse pentru watchlist pe acest server.`];
  const lines = entries.map(entry => tr`- ${inlineCode(entry.gameName, 100)} propus de ${formatUserReference(entry.createdBy || "")}`);
  return [tr`Jocuri propuse pentru watchlist (${entries.length}):`, ...lines];
}

function createWatchlistGameSuggestionHandler(deps: WatchlistGameSuggestionDeps) {
  const failures = createFailureLog(deps.logger, "WATCHLIST_GAME");
  const { GuildModel, GuildAuditLogModel, getGuildSettings, safeDefer, safeEdit, enforceCooldown, requireGuildAdmin } = deps;

  async function handleAdd(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    if (!(await enforceCooldown(interaction, "watchlist-game:add"))) return undefined;
    const gameName = normalizeGameName(optionsOf(interaction, "watchlist-game add", "add watchlist-game").text("game"));
    if (!gameName) throw refusal(tr`trebuie sa scrii numele jocului propus.`);
    const { record, added, evicted } = await saveWatchlistGameSuggestion(GuildModel, guildId, {
      gameName,
      createdBy: interaction.user?.id || ""
    });
    return added
      ? safeEdit(interaction, success(tr`jocul \`${record.gameName}\` a fost adaugat in lista de propuneri.${evictedSuggestionsNote(evicted, MAX_WATCHLIST_GAME_SUGGESTIONS)}`))
      : safeEdit(interaction, notice(tr`jocul \`${record.gameName}\` e deja in lista de propuneri a serverului.`));
  }

  async function handleList(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const limit = Math.max(1, Math.min(25, optionsOf(interaction, "watchlist-game list").integerIfGiven("numar") ?? 10));
    const settings = await getGuildSettings(guildId);
    return sendPaginatedEdit(
      interaction,
      payload => safeEdit(interaction, payload),
      watchlistGameSuggestionLines(listWatchlistGameSuggestions(settings, limit)),
      { ephemeral: true, allowedMentions: NO_MENTIONS }
    );
  }

  async function handleDelete(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    if (!(await requireGuildAdminAudited(requireGuildAdmin, GuildAuditLogModel, interaction, guildId, "/watchlist-game delete"))) return undefined;
    const gameName = normalizeGameName(optionsOf(interaction, "watchlist-game delete", "delete watchlist-game").text("game"));
    if (!gameName) throw refusal(tr`trebuie sa scrii numele jocului de sters.`);
    const deleted = await deleteWatchlistGameSuggestion(GuildModel, GuildAuditLogModel, guildId, gameName, {
      userId: interaction.user?.id || "",
      action: "watchlist_game_delete",
      details: gameName
    });
    await recordBotAuditEntry(GuildAuditLogModel, guildId, {
      userId: interaction.user?.id || "",
      command: "/watchlist-game delete",
      result: "Access granted.",
      details: deleted ? `stearsa: ${gameName}` : `negasita: ${gameName}`
    }).catch(failures.instead("recordBotAuditEntry", undefined, guildId));
    return deleted
      ? safeEdit(interaction, success(tr`jocul \`${gameName}\` a fost sters din propunerile watchlist.`))
      : safeEdit(interaction, tr`Nu am gasit jocul \`${gameName}\` in propunerile watchlist.`);
  }

  async function handleWatchlistGameSuggestion(interaction: DiscordInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    await safeDefer(interaction, true);
    if (isCommand(interaction, "watchlist-game add", "add watchlist-game")) return handleAdd(interaction, guildId);
    if (isCommand(interaction, "watchlist-game list")) return handleList(interaction, guildId);
    if (isCommand(interaction, "watchlist-game delete", "delete watchlist-game")) return handleDelete(interaction, guildId);
    throw refusal(tr`subcomanda \`/watchlist-game ${receivedSubcommand(interaction)}\` nu este recunoscuta.`);
  }

  return { handleWatchlistGameSuggestion };
}

function isWatchlistGameSuggestionCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "watchlist-game", "add watchlist-game", "delete watchlist-game");
}

function buildWatchlistGameSuggestionCommandHandler(target: WatchlistGameSuggestionContext) {
  const handlers = createWatchlistGameSuggestionHandler({
    GuildModel: target.GuildModel,
    GuildAuditLogModel: target.GuildAuditLogModel,
    getGuildSettings: target.getGuildSettings,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    enforceCooldown: target.enforceCooldown,
    requireGuildAdmin: target.requireGuildAdmin || defaultRequireGuildAdmin,
    logger: target.logger,
    MessageFlags: target.MessageFlags
  });
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isWatchlistGameSuggestionCommand(interaction),
    handle: (interaction) => handlers.handleWatchlistGameSuggestion(interaction)
  };
  return { handlers, ...command };
}

export default {
  createWatchlistGameSuggestionHandler,
  buildCommandHandler: buildWatchlistGameSuggestionCommandHandler
};

export const WATCHLIST_SUGGESTION_HANDLER_KEYS = [
  "GuildAuditLogModel",
  "GuildModel",
  "MessageFlags",
  "enforceCooldown",
  "getGuildSettings",
  "logger",
  "requireGuildAdmin",
  "safeDefer",
  "safeEdit"
] as const;

export type WatchlistSuggestionKeysProof = Proven<ExactKeys<Parameters<typeof buildWatchlistGameSuggestionCommandHandler>[0], typeof WATCHLIST_SUGGESTION_HANDLER_KEYS>>;
