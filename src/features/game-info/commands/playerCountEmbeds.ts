"use strict";

import type { GameConfig } from "../../../config/configTypes.js";
import type { SteamAppDetailsSummary, SteamCurrentPlayersSummary } from "../../../sources/sourceApis.js";
import type { PlayerCountRecord } from "../../player-count/playerCountSnapshotService.js";
import type { PlayerCountStats } from "../../player-count/playerCountTimeAnalysis.js";
import { playerCountDirectionLabel } from "../../player-count/playerCountTimeAnalysis.js";
import {
  embedTitle, INFO_COLOR,
  RESULT_LIMIT_DEFAULT,
  WARNING_COLOR,
  type DiscordEmbed
} from "./gameInfoEmbedPrimitives.js";
import { tr } from "../../../shared/language/botLanguage.js";
import { discordTime } from "../../../shared/discordMoment.js";
import { steamStoreUrl } from "../../../sources/steam/steamStoreLinks.js";

function formatPlayerCount(count: number): string {
  return new Intl.NumberFormat("en-US").format(count);
}

export function buildPlayerCountEmbed(
  query: string,
  appId: string | number,
  details: SteamAppDetailsSummary,
  players: SteamCurrentPlayersSummary,
  stats: PlayerCountStats | null = null,
  record: PlayerCountRecord | null = null
): DiscordEmbed {
  const current = players.success ? formatPlayerCount(players.playerCount) : tr`indisponibil`;
  const peak = stats ? tr`${formatPlayerCount(stats.maximum)} la ${discordTime(stats.peakAt, "F")}` : tr`indisponibil`;
  const observedRecord = record
    ? tr`${formatPlayerCount(record.playerCount)} la ${discordTime(record.reachedAt, "F")}`
    : tr`indisponibil`;
  return {
    title: embedTitle("Player count", details.name || query),
    url: steamStoreUrl(appId),
    color: players.success ? INFO_COLOR : WARNING_COLOR,
    description: tr`Jucatori activi pe Steam acum: **${current}**.`,
    fields: [
      { name: tr`Peak in ultimele 24h`, value: peak, inline: true },
      { name: tr`Directie`, value: playerCountDirectionLabel(stats?.direction ?? null), inline: true },
      { name: tr`Record observat`, value: observedRecord, inline: true }
    ]
  };
}

export function buildTopActiveGamesEmbed(items: Array<{ game: GameConfig; players: SteamCurrentPlayersSummary }>, limit = RESULT_LIMIT_DEFAULT, notChecked = 0): DiscordEmbed {
  const successful = items
    .filter(item => item.players.success)
    .sort((left, right) => right.players.playerCount - left.players.playerCount)
    .slice(0, limit);
  const missing = items.length - items.filter(item => item.players.success).length;
  if (!successful.length) {
    return {
      title: "Top active games",
      color: WARNING_COLOR,
      description: tr`Steam nu a returnat date valide de player count pentru jocurile verificate.`
    };
  }
  const base = tr`Top calculat din toate jocurile cunoscute de bot care au Steam appId.`;
  const missingNote = missing > 0 ? tr` ${missing} joc(uri) nu au putut fi verificate pe Steam acum si au fost omise.` : "";
  const subsetNote = notChecked > 0 ? tr` Topul e calculat din primele ${items.length} jocuri verificate; alte ${notChecked} nu au fost verificate in acest raspuns.` : "";
  return {
    title: "Top active games",
    color: INFO_COLOR,
    description: `${base}${missingNote}${subsetNote}`,
    fields: successful.map((item, index) => ({
      name: `${index + 1}. ${item.game.name}`,
      value: tr`${formatPlayerCount(item.players.playerCount)} jucatori activi pe Steam`,
      inline: false
    }))
  };
}

export function selectTopActiveGames(games: readonly GameConfig[]): readonly GameConfig[] {
  return games.filter(game => Boolean(game.appId));
}
