"use strict";

import type { SubcommandOf } from "../../command-catalog/commandPaths.js";
import type { YouTubeFilters } from "../../guild-config/youtubeSettingsTypes.js";
import type { DiscordInteraction, YouTubeInteractionDeps } from "./youtubeCommandTypes.js";
import { YOUTUBE_TITLE_WORD_LIMIT, normalizeYouTubeTitleWord } from "../youtubeDeliveryPolicy.js";
import {
  addYouTubeTitleWord,
  clearYouTubeTitleWords,
  removeYouTubeTitleWord,
  setYouTubeFilterFlag,
  setYouTubeMinDurationSeconds
} from "../youtubeGuildConfigRepository.js";
import { defaultFilters, formatFilters, onOff, sendYouTubePages } from "./youtubePresentation.js";

import { checkedInput } from "./youtubeCheckedInput.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { optionsOf } from "../../command-routing/receivedOptions.js";
import { notice, refusal, success } from "../../../shared/commandReply.js";

export const YOUTUBE_FILTER_SUBCOMMANDS = ["status", "min-duration", "shorts", "lives", "premieres"] as const satisfies readonly SubcommandOf<"youtube">[];

export function createYouTubeFilterCommands(deps: YouTubeInteractionDeps) {
  const { GuildModel, getGuildSettings, safeEdit, MessageFlags } = deps;

  async function filter(interaction: DiscordInteraction, guildId: string, subcommand: (typeof YOUTUBE_FILTER_SUBCOMMANDS)[number] | null): Promise<unknown> {
    const fieldBySubcommand: Record<"shorts" | "lives" | "premieres", keyof YouTubeFilters> = {
      shorts: "excludeShorts",
      lives: "excludeLives",
      premieres: "excludePremieres"
    };
    if (subcommand === "status") {
      return safeEdit(interaction, formatFilters(defaultFilters(await getGuildSettings(guildId))));
    }
    if (subcommand === "min-duration") {
      const seconds = optionsOf(interaction, "youtube filter min-duration").integer("seconds");
      if (seconds < 0 || seconds > 86400) {
        throw refusal(tr`durata minima trebuie sa fie intre 0 si 86400 secunde.`);
      }
      await setYouTubeMinDurationSeconds(GuildModel, guildId, seconds);
      return safeEdit(interaction, success(tr`durata minima YouTube este ${seconds}s.`));
    }
    const field = subcommand === null ? undefined : fieldBySubcommand[subcommand];
    const state = optionsOf(interaction, "youtube filter shorts", "youtube filter lives", "youtube filter premieres").text("state");
    if (subcommand === null || !field || (state !== "on" && state !== "off")) {
      throw refusal(tr`filtrul sau starea on/off nu este valida.`);
    }
    const enabled = state === "on";
    await setYouTubeFilterFlag(GuildModel, guildId, field, enabled);
    return safeEdit(interaction, success(tr`filtrul YouTube ${subcommand} este ${onOff(enabled)}.`));
  }

  async function titleFilter(
    interaction: DiscordInteraction,
    guildId: string,
    operation: "list" | "clear" | "add" | "remove"
  ): Promise<unknown> {
    const settings = await getGuildSettings(guildId);
    const words = settings?.youtubeTitleIncludeWords || [];
    if (operation === "list") {
      const header = tr`Filtrul inclusiv accepta titluri care contin cel putin una dintre valorile:`;
      const lines = words.length ? [header, ...words.map(word => `- \`${word}\``)] : [];
      return sendYouTubePages(interaction, payload => safeEdit(interaction, payload), MessageFlags.Ephemeral, lines, tr`Filtrul inclusiv de titlu este gol. Toate titlurile trec acest filtru.`);
    }
    if (operation === "clear") {
      await clearYouTubeTitleWords(GuildModel, guildId);
      return safeEdit(interaction, success(tr`filtrul inclusiv de titlu a fost golit.`));
    }
    const rawWord = optionsOf(interaction, "youtube add title-filter", "youtube remove title-filter").text("word");
    const checked = checkedInput(() => normalizeYouTubeTitleWord(rawWord));
    if (!checked.valid) throw refusal(checked.problem);
    const word = checked.value;
    if (operation === "add") {
      if (words.length >= YOUTUBE_TITLE_WORD_LIMIT && !words.includes(word)) {
        throw refusal(tr`filtrul poate avea cel mult ${YOUTUBE_TITLE_WORD_LIMIT} valori.`);
      }
      const outcome = await addYouTubeTitleWord(GuildModel, guildId, word);
      if (!outcome.saved) {
        throw refusal(tr`filtrul poate avea cel mult ${YOUTUBE_TITLE_WORD_LIMIT} valori (o comanda concurenta a ocupat ultimul loc).`);
      }
      return safeEdit(interaction, success(tr`\`${word}\` a fost adaugat in filtrul inclusiv de titlu.`));
    }
    if (!await removeYouTubeTitleWord(GuildModel, guildId, word)) {
      return safeEdit(interaction, notice(tr`\`${word}\` nu este in filtrul inclusiv de titlu. Vezi valorile cu \`/youtube title-filter list\`.`));
    }
    return safeEdit(interaction, success(tr`\`${word}\` a fost eliminat din filtrul inclusiv de titlu.`));
  }

  return { filter, titleFilter };
}
