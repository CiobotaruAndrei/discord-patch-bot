"use strict";
import { handledCommandError } from "../command-security/admin-access/commandOutcome.js";
import { createInteractionErrorPayload } from "./interactionErrorPayload.js";

import { readGuildCommand } from "../command-registry/commandMatch.js";
import type {
  ChatInputInteraction,
  OptionalSubcommandGroupOption,
  StringOption,
  SubcommandOption
} from "./discordInteractionPorts.js";
import { addWatchlistGame, applyGuildConfigUpdate, removeWatchlistGame } from "../guild-config/guildConfigRepository.js";
import type { DiscordReplyPayload } from "../../shared/discordReplyPayload.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GameConfig } from "../../config/configTypes.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { CommandHandler } from "../command-registry/commandHandler.js";
import { sendPaginatedEdit } from "../command-presentation/textPagination.js";

import { errorDetail } from "../../shared/errors.js";
import { findGameByKey } from "../../config/gameCatalog.js";
import { updatedDocument } from "../../shared/persistenceOutcome.js";
import type { Proven, ExactKeys } from "../../shared/dependencyKeyContract.js";
import { tr } from "../../shared/language/botLanguage.js";


type InteractionPayload = DiscordReplyPayload;
type MongoWriteResult = WriteCounts;
type Logger = (level: string, context: string, message: string, meta?: unknown) => void;
type GameFilterSurface = "set-games" | "watchlist";

type DiscordInteraction = ChatInputInteraction<SubcommandOption & OptionalSubcommandGroupOption & StringOption>;

type GameFilterInteractionDeps = {
  GuildModel: {
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: Record<string, unknown>): Promise<MongoWriteResult>;
  };
  logger?: Logger;
  getGuildSettings: (guildId: string) => Promise<GuildSettings | null>;
  safeDefer: (interaction: DiscordInteraction, ephemeral?: boolean) => Promise<void>;
  safeEdit: (interaction: DiscordInteraction, payload: InteractionPayload) => Promise<unknown>;
  formatUserError: (err: unknown, fallback: string) => string;
  MessageFlags: { Ephemeral: number };
};

type GameFilterContext = GameFilterInteractionDeps;

function createGameFilterInteractionHandlers(deps: GameFilterInteractionDeps) {
  const { GuildModel, getGuildSettings, safeDefer, safeEdit, formatUserError, logger } = deps;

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
        return safeEdit(interaction, tr`OK: Watchlist: **toate jocurile configurate sunt active**.`);
      }
      const lines = enabled.map((key) => {
        const game = findGameByKey(games, key);
        return game ? `- **${game.name}** (\`${game.key}\`)` : tr`- \`${key}\` *(cheie necunoscuta in config)*`;
      });
      const header = tr`OK: Jocuri in watchlist (${enabled.length}):`;
      return sendPaginatedEdit(interaction, payload => safeEdit(interaction, payload), [header, ...lines], { ephemeral: true });
    }

    if (sub === "reset") {
      try {
        await applyGuildConfigUpdate(GuildModel, guildId, { enabledGames: [] });
        return safeEdit(interaction, tr`OK: Watchlist resetat. Toate jocurile sunt active.`);
      } catch (err: unknown) {
        await safeEdit(interaction, formatUserError(err, tr`Eroare la resetare.`));
        return handledCommandError(errorDetail(err));
      }
    }

    const gameKey = interaction.options.getString("joc");
    const game = findGameByKey(games, gameKey);
    const storedKey = game?.key ?? String(gameKey);

    try {
      const settings = await getGuildSettings(guildId);
      const activeKeys = Array.isArray(settings?.enabledGames) ? settings.enabledGames.map(String) : [];
      if (sub === "add") {
        if (!game) {
          return safeEdit(interaction, tr`Eroare: Cheia \`${gameKey}\` nu exista in config. Foloseste \`/games\` pentru a vedea cheile valide.`);
        }
        await addWatchlistGame(GuildModel, guildId, game.key);
        const narrowed = activeKeys.length === 0
          ? tr` Pana acum erau active toate jocurile; de acum sunt active doar cele din watchlist.`
          : "";
        return safeEdit(interaction, tr`OK: **${game.name}** adaugat in watchlist.${narrowed}`);
      }
      if (sub === "remove") {
        const result = await removeWatchlistGame(GuildModel, guildId, storedKey);
        const displayName = game ? game.name : String(gameKey);
        const note = game ? "" : tr` *(cheie nu mai exista in config — am curatat-o)*`;
        if (!updatedDocument(result)) {
          if (activeKeys.length === 0) {
            return safeEdit(interaction, tr`Info: watchlist-ul este gol, deci toate jocurile configurate sunt active, inclusiv **${displayName}**. Ca sa excluzi un joc, adauga-le cu \`/watchlist add\` pe cele pe care le vrei.`);
          }
          return safeEdit(interaction, tr`Info: **${displayName}** nu era in watchlist, nimic de scos.`);
        }
        const emptied = activeKeys.every(key => key === storedKey)
          ? tr` Watchlist-ul este gol acum, deci toate jocurile configurate sunt din nou active.`
          : "";
        return safeEdit(interaction, tr`OK: **${displayName}** scos din watchlist.${note}${emptied}`);
      }
    } catch (err: unknown) {
      await safeEdit(interaction, formatUserError(err, tr`Eroare la modificarea listei de jocuri.`));
      return handledCommandError(errorDetail(err));
    }
    const label = surface === "watchlist" ? "/watchlist" : "/set games";
    const logContext = surface === "watchlist" ? "WATCHLIST" : "SET_GAMES";
    logger?.("WARN", logContext, `Subcomanda ${label} necunoscuta: ${sub}`);
    return safeEdit(interaction, tr`Eroare: Subcomanda \`${label} ${sub}\` nu este recunoscuta.`);
  }

  async function handleSetGames(interaction: DiscordInteraction, games: readonly GameConfig[], sub: string, guildId: string) {
    return handleGameFilterOperation(interaction, games, sub, guildId, "set-games");
  }

  async function handleSetGamesInteraction(interaction: DiscordInteraction, games: readonly GameConfig[]) {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    const group = interaction.options.getSubcommandGroup?.(false);
    const sub = group === "add" || group === "remove" ? group : interaction.options.getSubcommand();
    await safeDefer(interaction, true);
    return handleSetGames(interaction, games, sub, guildId);
  }

  async function handleWatchlistInteraction(interaction: DiscordInteraction, games: readonly GameConfig[]) {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    const cmd = interaction.commandName;
    const sub = cmd === "add" || cmd === "remove" ? cmd : interaction.options.getSubcommand();
    await safeDefer(interaction, true);
    return handleGameFilterOperation(interaction, games, sub, guildId, "watchlist");
  }

  return { handleSetGames, handleSetGamesInteraction, handleWatchlistInteraction };
}

function isSetGamesCommand(interaction: unknown): boolean {
  const route = readGuildCommand(interaction);
  if (route?.commandName !== "set") return false;
  return route.group === "games" || ((route.group === "add" || route.group === "remove") && route.subcommand === "games");
}

function isWatchlistCommand(interaction: unknown): boolean {
  const route = readGuildCommand(interaction);
  if (!route) return false;
  if (route.commandName === "watchlist") return route.subcommand !== "coverage";
  return (route.commandName === "add" || route.commandName === "remove") && route.subcommand === "watchlist";
}


function buildGameFilterCommandHandler(target: GameFilterContext) {
  const handlers = createGameFilterInteractionHandlers({
    GuildModel: target.GuildModel,
    logger: target.logger,
    getGuildSettings: target.getGuildSettings,
    safeDefer: target.safeDefer,
    safeEdit: target.safeEdit,
    formatUserError: target.formatUserError,
    MessageFlags: target.MessageFlags
  });

  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => Boolean(
      isSetGamesCommand(interaction) || isWatchlistCommand(interaction)
    ),
    handle: async (interaction, games) => {
      const di = interaction;
      try {
        if (isWatchlistCommand(di)) return await handlers.handleWatchlistInteraction(di, games);
        return await handlers.handleSetGamesInteraction(di, games);
      } catch (err: unknown) {
        target.logger?.("ERROR", "GAME_FILTER_INTERACTION", "Eroare in handler-ul de filtru jocuri", errorDetail(err));
        const payload = createInteractionErrorPayload(target.MessageFlags);
        try {
          if ((di.deferred || di.replied) && typeof di.followUp === "function") await di.followUp(payload);
          else if (typeof di.reply === "function") await di.reply(payload);
        } catch {}
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

export default { createGameFilterInteractionHandlers, buildCommandHandler: buildGameFilterCommandHandler };

export const GAME_FILTER_HANDLER_KEYS = [
  "GuildModel",
  "MessageFlags",
  "formatUserError",
  "getGuildSettings",
  "logger",
  "safeDefer",
  "safeEdit"
] as const;

export type GameFilterKeysProof = Proven<ExactKeys<Parameters<typeof buildGameFilterCommandHandler>[0], typeof GAME_FILTER_HANDLER_KEYS>>;
