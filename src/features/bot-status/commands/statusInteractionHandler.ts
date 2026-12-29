"use strict";

import type { LoggerFunction } from "../../../shared/logging.js";
import { isCommand, matchesGuildCommand } from "../../command-routing/commandMatch.js";
import type {
  AlwaysReplies,
  ChatInputInteraction,
  InteractionUserRef,
  StringOption,
  SubcommandOption
} from "../../command-routing/discordInteractionPorts.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { InteractionMessage } from "../../command-presentation/paginationTypes.js";
import type { GuildSettings } from "../../guild-config/guildSettingsTypes.js";
import type { GameServerStatus } from "../../command-presentation/gameStatusEmbeds.js";
import type { CommandHandler } from "../../command-routing/commandHandler.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { errorMessage, errorDetail } from "../../../shared/errors.js";
import type { Proven, ExactKeys } from "../../../shared/dependencyKeyContract.js";
import { tr } from "../../../shared/language/botLanguage.js";

type DiscordInteraction = ChatInputInteraction<Partial<SubcommandOption> & StringOption> & AlwaysReplies & { user?: InteractionUserRef | null };

type StatusDeclaredKeysDeps = {
  logger: LoggerFunction;
  enforceCooldown(interaction: DiscordInteraction, command: string): Promise<boolean>;
  startCommandLog(interaction: DiscordInteraction, command: string, extra?: Record<string, unknown>): (status?: string, endExtra?: Record<string, unknown>) => void;
  safeDefer(interaction: DiscordInteraction, ephemeral?: boolean): Promise<void>;
  safeEdit(interaction: DiscordInteraction, payload: unknown): Promise<InteractionMessage | null>;
  findGameAndSuggestion(text: unknown, games: readonly GameConfig[]): { game: GameConfig | null; suggestion: GameConfig | null };
  fetchGameStatus(game: GameConfig): Promise<unknown>;
  fetchGameStatusSummary?(game: GameConfig): Promise<GameServerStatus>;
  getGuildSettings?(guildId: string): Promise<GuildSettings | null>;
  handlePagination?<TItem, TEmbed>(
    message: InteractionMessage,
    authorId: string,
    prefix: string,
    items: TItem[],
    itemsPerPage: number,
    generateEmbeds: (page: number, totalPages: number) => TEmbed[]
  ): Promise<void>;
  MessageFlags: { Ephemeral: number };
};

const STATUS_PAGE_SIZE = 10;

function supportsServerStatus(game: GameConfig): boolean {
  return game.type === "epic_games" || game.key === "roblox";
}

function stateIcon(state: GameServerStatus["state"]): string {
  if (state === "online") return "🟢";
  if (state === "maintenance") return "🟡";
  if (state === "degraded") return "🟠";
  return "⚪";
}

function createStatusInteractionHandler(deps: StatusDeclaredKeysDeps) {
  const {
    enforceCooldown, startCommandLog, safeDefer, safeEdit,
    findGameAndSuggestion, fetchGameStatus, MessageFlags
  } = deps;

  async function handleGame(interaction: DiscordInteraction, games: readonly GameConfig[]): Promise<unknown> {
    const gameText = interaction.options.getString("joc");
    if (!gameText) return interaction.reply({ content: tr`Eroare: Trebuie sa specifici un joc.`, flags: MessageFlags.Ephemeral });
    const endLog = startCommandLog(interaction, "status game", { query: gameText });
    await safeDefer(interaction);
    const { game, suggestion } = findGameAndSuggestion(gameText, games);
    if (!game) {
      endLog("not_found", { suggestion: suggestion?.key });
      return safeEdit(interaction, suggestion
        ? tr`Eroare: Nu am gasit jocul. Te refereai cumva la **${suggestion.name}** (\`${suggestion.key}\`)?`
        : tr`Eroare: Nu am gasit jocul in baza mea de date.`);
    }
    const embed = await fetchGameStatus(game);
    endLog("ok", { gameKey: game.key });
    return safeEdit(interaction, { content: tr`OK: Informatii preluate pentru **${game.name}**:`, embeds: [embed] });
  }

  async function handleWatchlist(interaction: DiscordInteraction, games: readonly GameConfig[]): Promise<unknown> {
    const guildId = interaction.guild?.id;
    if (!guildId) return undefined;
    const endLog = startCommandLog(interaction, "status watchlist");
    await safeDefer(interaction);
    const settings = deps.getGuildSettings ? await deps.getGuildSettings(guildId) : null;
    const enabled = Array.isArray(settings?.enabledGames) ? new Set(settings.enabledGames) : null;
    const watched = games.filter(game => (!enabled || enabled.size === 0 || enabled.has(game.key)) && supportsServerStatus(game));
    if (!watched.length) {
      endLog("no_supported_games");
      return safeEdit(interaction, tr`Info: niciun joc din watchlist nu are o sursa de server status integrata.`);
    }
    const settled = await Promise.allSettled(watched.map(async game => ({
      game,
      status: deps.fetchGameStatusSummary
        ? await deps.fetchGameStatusSummary(game)
        : { state: "unknown", label: tr`Necunoscut`, detail: tr`Indisponibil`, checkedAt: new Date(), statusUrl: "" } as GameServerStatus
    })));
    const results = settled.map((result, index) => result.status === "fulfilled"
      ? result.value
      : {
          game: watched[index],
          status: { state: "unknown", label: tr`Necunoscut`, detail: errorMessage(result.reason), checkedAt: new Date(), statusUrl: "" } as GameServerStatus
        });
    const render = (page: number, totalPages: number) => {
      const chunk = results.slice(page * STATUS_PAGE_SIZE, (page + 1) * STATUS_PAGE_SIZE);
      return [{
        title: tr`Status servere pentru watchlist`,
        color: 0x5865f2,
        description: chunk.map(item => tr`${stateIcon(item.status.state)} **${item.game.name}** — ${item.status.label}\nUltima verificare: <t:${Math.floor(item.status.checkedAt.getTime() / 1000)}:R>`).join("\n\n"),
        footer: { text: tr`Pagina ${page + 1}/${totalPages}` }
      }];
    };
    const message = await safeEdit(interaction, { embeds: render(0, Math.ceil(results.length / STATUS_PAGE_SIZE)) });
    if (message && interaction.user?.id && deps.handlePagination) await deps.handlePagination(message, interaction.user.id, "status_watchlist", results, STATUS_PAGE_SIZE, render);
    endLog("ok", { count: results.length });
    return message;
  }

  async function handleStatusInteraction(interaction: DiscordInteraction, games: readonly GameConfig[]): Promise<unknown> {
    const forWatchlist = isCommand(interaction, "status watchlist");
    if (!forWatchlist && !interaction.options.getString("joc")) {
      return interaction.reply({ content: tr`Eroare: Trebuie sa specifici un joc.`, flags: MessageFlags.Ephemeral });
    }
    if (!(await enforceCooldown(interaction, "status"))) return undefined;
    return forWatchlist ? handleWatchlist(interaction, games) : handleGame(interaction, games);
  }

  return { handleStatusInteraction };
}

function isStatusCommand(interaction: unknown): boolean {
  return matchesGuildCommand(interaction, "status");
}

function buildStatusCommandHandler(target: StatusDeclaredKeysDeps) {
  const handlers = createStatusInteractionHandler(target);
  const command: CommandHandler<DiscordInteraction> = {
    canHandle: (interaction: unknown): boolean => isStatusCommand(interaction),
    handle: async (interaction, games) => {
      try {
        return await handlers.handleStatusInteraction(interaction, games);
      } catch (err: unknown) {
        loggerFailure(target, err);
        const payload = { content: tr`Eroare: nu am putut verifica starea serverelor.`, flags: target.MessageFlags.Ephemeral };
        try {
          if ((interaction.deferred || interaction.replied) && interaction.followUp) await interaction.followUp(payload);
          else await interaction.reply(payload);
        } catch {}
        return handledCommandError(errorDetail(err));
      }
    }
  };
  return { handlers, ...command };
}

function loggerFailure(target: StatusDeclaredKeysDeps, error: unknown): void {
  target.logger("ERROR", "STATUS_INTERACTION", "Eroare in handler-ul /status", errorDetail(error));
}

export default { createStatusInteractionHandler, buildCommandHandler: buildStatusCommandHandler };

export const STATUS_HANDLER_KEYS = [
  "MessageFlags",
  "enforceCooldown",
  "fetchGameStatus",
  "fetchGameStatusSummary",
  "findGameAndSuggestion",
  "getGuildSettings",
  "handlePagination",
  "logger",
  "safeDefer",
  "safeEdit",
  "startCommandLog"
] as const;

export type StatusKeysProof = Proven<ExactKeys<Parameters<typeof buildStatusCommandHandler>[0], typeof STATUS_HANDLER_KEYS>>;
