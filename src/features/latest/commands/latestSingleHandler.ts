"use strict";

import type { CommandLogEnd } from "../../command-presentation/presentationContracts.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import type {
  AlwaysReplies,
  InteractionGuildRef,
  StringOption
} from "../../command-routing/discordInteractionPorts.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { EmbeddableUpdate, NormalizedUpdate } from "../../../sources/sourceTypes.js";

import { errorDetail, errorMessage } from "../../../shared/errors.js";
import { handledCommandError } from "../../admin-access/commandOutcome.js";
import { createLoadEstimate } from "./loadEstimate.js";
import { tr } from "../../../shared/language/botLanguage.js";

type NotificationMode = "compact" | "detailed";

type DiscordInteraction = { guild?: InteractionGuildRef | null; options: StringOption } & AlwaysReplies;

type CacheEntry<T> = { data: T; expiresAt: number };
type SingleCache = Map<string, CacheEntry<NormalizedUpdate | null>>;

interface GuildSettingsLite {
  notificationMode?: NotificationMode;
}

export interface LatestSingleHandlerDeps {
  logger: LoggerFunction;
  enforceCooldown: (interaction: DiscordInteraction, command: string) => Promise<boolean>;
  startCommandLog: (interaction: DiscordInteraction, command: string, extra?: Record<string, unknown>) => CommandLogEnd;
  safeDefer: (interaction: DiscordInteraction) => Promise<unknown>;
  safeEdit: (interaction: DiscordInteraction, payload: unknown) => Promise<unknown | null>;
  findGameAndSuggestion: (query: string, games: readonly GameConfig[]) => { game: GameConfig | null; suggestion: GameConfig | null };
  executeFetchWithCircuitBreaker: (game: GameConfig) => Promise<{ latest?: NormalizedUpdate | null; error?: string | null }>;
  cache: { single: SingleCache };
  cacheGetLRU: <T>(map: Map<string, CacheEntry<T>>, key: string) => T | null;
  cacheSetLRU: <T>(map: Map<string, CacheEntry<T>>, key: string, data: T, ttlMs: number, maxSize: number) => void;
  getSystemTimes: () => Promise<{ single?: number }>;
  saveSystemTime: (key: string, value: number) => Promise<unknown>;
  smoothTime: (estimate: number, actual: number) => number;
  getGuildSettings: (guildId: string) => Promise<GuildSettingsLite | null>;
  formatUserError: (err: unknown, fallback: string, code?: string) => string;
  buildUpdateEmbed: (gameName: string, latest: EmbeddableUpdate, mode: NotificationMode) => unknown;
  CACHE_TTL_MS: number;
  SINGLE_CACHE_MAX_SIZE: number;
  MessageFlags: { Ephemeral: number };
}

export function createLatestSingleHandler(deps: LatestSingleHandlerDeps) {
  const {
    enforceCooldown, startCommandLog, safeDefer, safeEdit,
    findGameAndSuggestion, executeFetchWithCircuitBreaker,
    cache, cacheGetLRU, cacheSetLRU, CACHE_TTL_MS, SINGLE_CACHE_MAX_SIZE,
    getGuildSettings, formatUserError, buildUpdateEmbed,
    MessageFlags
  } = deps;
  const loadEstimate = createLoadEstimate(deps, "single");

  async function handleLatestSingle(interaction: DiscordInteraction, games: readonly GameConfig[]) {
    const gameText = interaction.options.getString("joc");
    if (!gameText) {
      return interaction.reply({ content: tr`Eroare: Trebuie sa specifici un joc.`, flags: MessageFlags.Ephemeral });
    }
    if (!(await enforceCooldown(interaction, "latest update"))) return;
    const endLog = startCommandLog(interaction, "latest update", { query: gameText });
    await safeDefer(interaction);

    const estMs = await loadEstimate.read();
    await safeEdit(interaction, tr`Se incarca: *Ma conectez... Durata estimata: **${Math.max(1, Math.ceil(estMs / 1000))} secunde**.*`);
    const startTime = Date.now();
    const { game, suggestion } = findGameAndSuggestion(gameText, games);
    if (!game) {
      endLog("not_found", { suggestion: suggestion?.key });
      let errText = tr`Eroare: Nu am gasit jocul.`;
      if (suggestion) errText += tr` Te refereai cumva la **${suggestion.name}** (\`${suggestion.key}\`)?`;
      return safeEdit(interaction, errText);
    }
    try {
      let latest = cacheGetLRU(cache.single, game.key);
      if (latest === null) {
        const res = await executeFetchWithCircuitBreaker(game);
        if (res.error) throw new Error(res.error);
        latest = res.latest ?? null;
        if (latest) cacheSetLRU(cache.single, game.key, latest, CACHE_TTL_MS, SINGLE_CACHE_MAX_SIZE);
        await loadEstimate.record(estMs, Date.now() - startTime);
      }
      if (!latest) {
        endLog("no_data", { gameKey: game.key });
        return safeEdit(interaction, tr`Info: Nu am gasit niciun update pentru **${game.name}**.`);
      }
      const guildId = interaction.guild?.id;
      const guild = guildId ? await getGuildSettings(guildId) : null;
      endLog("ok", { gameKey: game.key });
      return safeEdit(interaction, {
        content: `OK: Update **${game.name}**:`,
        embeds: [buildUpdateEmbed(game.name, latest, guild?.notificationMode || "detailed")]
      });
    } catch (err: unknown) {
      endLog("error", { gameKey: game.key, errorMsg: errorMessage(err) });
      await safeEdit(interaction, formatUserError(err, tr`Nu am putut prelua acest update.`, "ERR_LATEST_SINGLE"));
      return handledCommandError(errorDetail(err));
    }
  }

  return { handleLatestSingle };
}
