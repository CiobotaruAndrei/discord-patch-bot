"use strict";
import type { LoggerFunction } from "../../../shared/logging.js";
import type { GuildWriteModel } from "../guildDocumentWrites.js";
import { isCommand, matchesGuildCommand, receivedSubcommand } from "../../command-routing/commandMatch.js";

import type {
  ChatInputInteraction,
  OptionalSubcommandGroupOption,
  StringOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import { addWatchlistGame, removeWatchlistGame, resetWatchlist } from "../guildConfigRepository.js";
import type { DiscordReplyPayload } from "../../../shared/discordReplyPayload.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { GuildSettings } from "../guildSettingsTypes.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { sendPaginatedEdit } from "../../../shared/textPagination.js";

import { findGameByKey, findGameByName } from "../../../config/gameCatalog.js";
import { updatedDocument } from "../../../shared/persistenceOutcome.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { notice, refusal, success } from "../../../shared/commandReply.js";

type InteractionPayload = DiscordReplyPayload;
type GameFilterSurface = "set-games" | "watchlist";

type DiscordInteraction = ChatInputInteraction<SubcommandOption & OptionalSubcommandGroupOption & StringOption>;

type GameFilterInteractionDeps = {
  GuildModel: GuildWriteModel;
  logger?: LoggerFunction;
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  safeDefer: (interaction: DiscordInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: DiscordInteraction, payload: InteractionPayload) => Promise<unknown>;
  MessageFlags: { Ephemeral: number };
};

type GameFilterContext = GameFilterInteractionDeps;

function createGameFilterInteractionHandlers(deps: GameFilterInteractionDeps) {
  const { GuildModel, getGuildSettings, safeDefer, safeEdit, logger } = deps;

  async function handleGameFilterOperation(
    interaction: DiscordInteraction,
    games: readonly GameConfig[],
    sub: string,
    guildId: string,
    surface: GameFilterSurface
  ) {
    if (sub === "show" || sub === "list") {
      const guild = await getGuildSettings(guildId);
      const enabled = Array.isArray(guild?.enabledGames) ? guild.enabledGames.map(String) : [];
      if (enabled.length === 0) {
        return safeEdit(interaction, success(tr`Watchlist: **toate jocurile configurate sunt active**.`));
      }
      const lines = enabled.map((key) => {
        const game = findGameByKey(games, key);
        return game ? `- **${game.name}** (\`${game.key}\`)` : tr`- \`${key}\` *(cheie necunoscuta in config)*`;
      });
      const header = success(tr`Jocuri in watchlist (${enabled.length}):`);
      return sendPaginatedEdit(interaction, payload => safeEdit(interaction, payload), [header, ...lines], { ephemeral: true });
    }

    if (sub === "reset") {
      try {
        await resetWatchlist(GuildModel, guildId);
        return safeEdit(interaction, success(tr`Watchlist resetat. Toate jocurile sunt active.`));
      } catch (err: unknown) {
        throw commandFailure(err, tr`Eroare la resetare.`);
      }
    }

    const gameKey = optionsOf(interaction, "set add games", "set remove games", "add watchlist", "remove watchlist").text("joc");
    const game = findGameByName(games, gameKey);
    const storedKey = game?.key ?? gameKey;

    try {
      const settings = await getGuildSettings(guildId);
      const activeKeys = Array.isArray(settings?.enabledGames) ? settings.enabledGames.map(String) : [];
      if (sub === "add") {
        if (!game) {
          throw refusal(tr`Cheia \`${gameKey}\` nu exista in config. Foloseste \`/games\` pentru a vedea cheile valide.`);
        }
        await addWatchlistGame(GuildModel, guildId, game.key);
        const narrowed = activeKeys.length === 0
          ? tr` Pana acum erau active toate jocurile; de acum sunt active doar cele din watchlist.`
          : "";
        return safeEdit(interaction, success(tr`**${game.name}** adaugat in watchlist.${narrowed}`));
      }
      if (sub === "remove") {
        const result = await removeWatchlistGame(GuildModel, guildId, storedKey);
        const displayName = game ? game.name : String(gameKey);
        const note = game ? "" : tr` *(cheie nu mai exista in config — am curatat-o)*`;
        if (!updatedDocument(result)) {
          if (activeKeys.length === 0) {
            return safeEdit(interaction, notice(tr`watchlist-ul este gol, deci toate jocurile configurate sunt active, inclusiv **${displayName}**. Ca sa excluzi un joc, adauga-le cu \`/add watchlist\` pe cele pe care le vrei.`));
          }
          return safeEdit(interaction, notice(tr`**${displayName}** nu era in watchlist, nimic de scos.`));
        }
        const emptied = activeKeys.every(key => key === storedKey)
          ? tr` Watchlist-ul este gol acum, deci toate jocurile configurate sunt din nou active.`
          : "";
        return safeEdit(interaction, success(tr`**${displayName}** scos din watchlist.${note}${emptied}`));
      }
    } catch (err: unknown) {
      throw commandFailure(err, tr`Eroare la modificarea listei de jocuri.`);
    }
    const label = surface === "watchlist" ? "/watchlist" : "/set games";
    const logContext = surface === "watchlist" ? "WATCHLIST" : "SET_GAMES";
    logger?.("WARN", logContext, `Subcomanda ${label} necunoscuta: ${sub}`);
    throw refusal(tr`Subcomanda \`${label} ${sub}\` nu este recunoscuta.`);
  }

  async function handleSetGames(interaction: DiscordInteraction, games: readonly GameConfig[], sub: string, guildId: string) {
    return handleGameFilterOperation(interaction, games, sub, guildId, "set-games");
  }

  async function handleSetGamesInteraction(interaction: DiscordInteraction, games: readonly GameConfig[]) {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    const operation = isCommand(interaction, "set add games") ? "add"
      : isCommand(interaction, "set remove games") ? "remove"
        : receivedSubcommand(interaction);
    await safeDefer(interaction, true);
    return handleSetGames(interaction, games, operation, guildId);
  }

  async function handleWatchlistInteraction(interaction: DiscordInteraction, games: readonly GameConfig[]) {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    const operation = isCommand(interaction, "add watchlist") ? "add"
      : isCommand(interaction, "remove watchlist") ? "remove"
        : receivedSubcommand(interaction);
    await safeDefer(interaction, true);
    return handleGameFilterOperation(interaction, games, operation, guildId, "watchlist");
  }

  return { handleSetGames, handleSetGamesInteraction, handleWatchlistInteraction };
}

function isSetGamesCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "set games", "set add games", "set remove games");
}

function isWatchlistCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "watchlist show", "watchlist reset", "add watchlist", "remove watchlist");
}

function buildGameFilterCommandHandler(target: GameFilterContext) {
  const handlers = createGameFilterInteractionHandlers({
    GuildModel: target.GuildModel,
    logger: target.logger,
    getGuildSettings: target.getGuildSettings,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    MessageFlags: target.MessageFlags
  });

  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => Boolean(
      isSetGamesCommand(interaction) || isWatchlistCommand(interaction)
    ),
    handle: async (interaction, games) => {
      const di = interaction;
      if (isWatchlistCommand(di)) return handlers.handleWatchlistInteraction(di, games);
      return handlers.handleSetGamesInteraction(di, games);
    }
  };
  return { handlers, ...command };
}

export default { createGameFilterInteractionHandlers, buildCommandHandler: buildGameFilterCommandHandler };

export const GAME_FILTER_HANDLER_KEYS = [
  "GuildModel",
  "MessageFlags",
  "getGuildSettings",
  "logger",
  "safeDefer",
  "safeEdit"
] as const;

export type GameFilterKeysProof = Proven<ExactKeys<Parameters<typeof buildGameFilterCommandHandler>[0], typeof GAME_FILTER_HANDLER_KEYS>>;
