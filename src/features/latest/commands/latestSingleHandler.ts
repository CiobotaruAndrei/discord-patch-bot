"use strict";

import type { ExpiringMemory } from "../../../shared/expiringMemory.js";
import { timeNow } from "../../../shared/clock.js";
import type { LoggerFunction } from "../../../shared/logging.js";
import type { CommandLogEnd } from "../../command-presentation/presentationContracts.js";
import type {
  AlwaysReplies,
  InteractionGuildRef,
  StringOption
} from "../../command-routing/discordInteractionPorts.js";
import type { GameConfig } from "../../../config/configTypes.js";
import type { EmbeddableUpdate, NormalizedUpdate } from "../../../sources/sourceTypes.js";

import { errorMessage } from "../../../shared/errors.js";
import { createLoadEstimate } from "./loadEstimate.js";
import { commandFailure } from "../../command-routing/commandFailure.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { notice, refusal, success } from "../../../shared/commandReply.js";

type NotificationMode = "compact" | "detailed";

type DiscordInteraction = { guild?: InteractionGuildRef | null; options: StringOption } & AlwaysReplies;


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
  cache: { single: ExpiringMemory<NormalizedUpdate> };
  getSystemTimes: () => Promise<{ single?: number }>;
  saveSystemTime: (key: string, value: number) => Promise<unknown>;
  smoothTime: (estimate: number, actual: number) => number;
  getGuildSettings: (guildId: string) => Promise<GuildSettingsLite | null>;
  buildUpdateEmbed: (gameName: string, latest: EmbeddableUpdate, mode: NotificationMode) => unknown;
}

export function createLatestSingleHandler(deps: LatestSingleHandlerDeps) {
  const {
    enforceCooldown, startCommandLog, safeDefer, safeEdit,
    findGameAndSuggestion, executeFetchWithCircuitBreaker,
    cache,
    getGuildSettings, buildUpdateEmbed,
  } = deps;
  const loadEstimate = createLoadEstimate(deps, "single");

  async function handleLatestSingle(interaction: DiscordInteraction, games: readonly GameConfig[]) {
    const gameText = optionsOf(interaction, "latest update").text("joc");
    if (!(await enforceCooldown(interaction, "latest update"))) return;
    const endLog = startCommandLog(interaction, "latest update", { query: gameText });
    await safeDefer(interaction);

    const estMs = await loadEstimate.read();
    await safeEdit(interaction, tr`Se incarca: *Ma conectez... Durata estimata: **${Math.max(1, Math.ceil(estMs / 1000))} secunde**.*`);
    const startTime = timeNow();
    const { game, suggestion } = findGameAndSuggestion(gameText, games);
    if (!game) {
      endLog("not_found", { suggestion: suggestion?.key });
      let errText = tr`Nu am gasit jocul.`;
      if (suggestion) errText += tr` Te refereai cumva la **${suggestion.name}** (\`${suggestion.key}\`)?`;
      throw refusal(errText);
    }
    try {
      let latest = cache.single.get(game.key) ?? null;
      if (latest === null) {
        const res = await executeFetchWithCircuitBreaker(game);
        if (res.error) throw new Error(res.error);
        latest = res.latest ?? null;
        if (latest) cache.single.set(game.key, latest);
        await loadEstimate.record(estMs, timeNow() - startTime);
      }
      if (!latest) {
        endLog("no_data", { gameKey: game.key });
        return safeEdit(interaction, notice(tr`Nu am gasit niciun update pentru **${game.name}**.`));
      }
      const guildId = interaction.guild?.id;
      const guild = guildId ? await getGuildSettings(guildId) : null;
      endLog("ok", { gameKey: game.key });
      return safeEdit(interaction, {
        content: success(`Update **${game.name}**:`),
        embeds: [buildUpdateEmbed(game.name, latest, guild?.notificationMode || "detailed")]
      });
    } catch (err: unknown) {
      endLog("error", { gameKey: game.key, errorMsg: errorMessage(err) });
      throw commandFailure(err, tr`Nu am putut prelua acest update.`, "ERR_LATEST_SINGLE");
    }
  }

  return { handleLatestSingle };
}
