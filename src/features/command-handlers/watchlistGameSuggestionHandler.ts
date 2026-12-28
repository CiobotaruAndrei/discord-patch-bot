"use strict";

import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import { matchesCommand } from "../command-registry/commandMatch.js";
import type {
  ChatInputInteraction,
  IntegerOption,
  PartialInteractionUserRef,
  StringOption,
  SubcommandOption
} from "./discordInteractionPorts.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import type { WatchlistGameSuggestionEntry } from "../admin-records/adminRecordsTypes.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import { sendPaginatedEdit } from "../command-presentation/textPagination.js";
import { evictedSuggestionsNote } from "../command-presentation/suggestionCapacityMessages.js";
import { deleteWatchlistGameSuggestion, listWatchlistGameSuggestions, MAX_WATCHLIST_GAME_SUGGESTIONS, saveWatchlistGameSuggestion } from "../admin-records/watchlistGameSuggestionsRepository.js";
import { recordBotAuditEntry } from "../admin-records/auditLogRepository.js";
import { requireGuildAdminAudited } from "../command-security/admin-access/runtimeAdminAudit.js";
import { inlineCode, formatUserReference, NO_MENTIONS } from "../../shared/discordText.js";

import { errorDetail } from "../../shared/errors.js";
import defaultRequireGuildAdminModule from "../command-security/admin-access/adminPermissionGuard.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { tr } from "../../shared/language/botLanguage.js";
const defaultRequireGuildAdmin: RequireGuildAdmin = defaultRequireGuildAdminModule;

type InteractionPayload = DiscordReplyPayload;
type Logger = (level: string, context: string, message: string, meta?: unknown) => void;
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
  logger: Logger;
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
  const { GuildModel, GuildAuditLogModel, getGuildSettings, safeDefer, safeEdit, enforceCooldown, requireGuildAdmin } = deps;

  async function handleAdd(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    if (!(await enforceCooldown(interaction, "watchlist-game:add"))) return undefined;
    const gameName = normalizeGameName(String(interaction.options.getString("game", true) || ""));
    if (!gameName) return safeEdit(interaction, tr`Eroare: trebuie sa scrii numele jocului propus.`);
    const { record, added, evicted } = await saveWatchlistGameSuggestion(GuildModel, guildId, {
      gameName,
      createdBy: interaction.user?.id || ""
    });
    return added
      ? safeEdit(interaction, tr`OK: jocul \`${record.gameName}\` a fost adaugat in lista de propuneri.${evictedSuggestionsNote(evicted, MAX_WATCHLIST_GAME_SUGGESTIONS)}`)
      : safeEdit(interaction, tr`Info: jocul \`${record.gameName}\` e deja in lista de propuneri a serverului.`);
  }

  async function handleList(interaction: DiscordInteraction, guildId: string): Promise<unknown> {
    const limit = Math.max(1, Math.min(25, interaction.options.getInteger("numar") ?? 10));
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
    const gameName = normalizeGameName(String(interaction.options.getString("game", true) || ""));
    if (!gameName) return safeEdit(interaction, tr`Eroare: trebuie sa scrii numele jocului de sters.`);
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
    }).catch(() => undefined);
    return deleted
      ? safeEdit(interaction, tr`OK: jocul \`${gameName}\` a fost sters din propunerile watchlist.`)
      : safeEdit(interaction, tr`Nu am gasit jocul \`${gameName}\` in propunerile watchlist.`);
  }

  async function handleWatchlistGameSuggestion(interaction: DiscordInteraction): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    await safeDefer(interaction, true);
    const resource = interaction.options.getSubcommand();
    const subcommand = interaction.commandName === "add" ? "add"
      : interaction.commandName === "delete" ? "delete"
        : resource;
    if (interaction.commandName !== "watchlist-game" && resource !== "watchlist-game") {
      return safeEdit(interaction, tr`Eroare: ruta pentru propuneri watchlist nu este recunoscuta.`);
    }
    if (subcommand === "add") return handleAdd(interaction, guildId);
    if (subcommand === "list") return handleList(interaction, guildId);
    if (subcommand === "delete") return handleDelete(interaction, guildId);
    return safeEdit(interaction, tr`Eroare: subcomanda \`/watchlist-game ${subcommand}\` nu este recunoscuta.`);
  }

  return { handleWatchlistGameSuggestion };
}

function isWatchlistGameSuggestionCommand(interaction: unknown): boolean {
  return matchesCommand(interaction, { commandNames: ["watchlist-game"] })
    || matchesCommand(interaction, { commandNames: ["add", "delete"], subcommand: "watchlist-game" });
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
    handle: async (interaction) => {
      try {
        return await handlers.handleWatchlistGameSuggestion(interaction);
      } catch (err: unknown) {
        target.logger("ERROR", "WATCHLIST_GAME_COMMAND", "Eroare in /watchlist-game", errorDetail(err));
        const payload = { content: tr`Eroare: nu am putut procesa propunerea watchlist.`, flags: target.MessageFlags.Ephemeral };
        try {
          if ((interaction.deferred || interaction.replied) && typeof interaction.followUp === "function") await interaction.followUp(payload);
          else if (typeof interaction.reply === "function") await interaction.reply(payload);
        } catch {}
        return handledCommandError(errorDetail(err));
      }
    }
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
