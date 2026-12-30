import { isDeepStrictEqual } from "node:util";

import type { GuildConfigurationSettings } from "../guild-config/guildSettingsTypes.js";
import { listOf, recordOf } from "../../shared/unknownValues.js";

type SettingKey = keyof GuildConfigurationSettings;
type Entry = Record<string, unknown>;

const CHOSEN_BY_ADMIN: Partial<Record<SettingKey, readonly string[]>> = {
  youtubeChannels: ["channelId"],
  priceAlerts: ["gameKey", "threshold", "currency"],
  futureReleaseGames: ["gameName", "manualReleaseDate", "preorderPrice"]
};

function entriesOf(value: unknown): Entry[] {
  return listOf(value).map(recordOf);
}

function pricedBySteam(...lists: readonly Entry[][]): Set<unknown> {
  return new Set(lists.flat().filter(game => game.sourceAppId).map(game => game.gameName));
}

export function sameChosenSetting(key: SettingKey, current: unknown, saved: unknown): boolean {
  const fields = CHOSEN_BY_ADMIN[key];
  if (!fields || !Array.isArray(current) || !Array.isArray(saved)) return isDeepStrictEqual(current ?? null, saved ?? null);
  const [currentEntries, savedEntries] = [entriesOf(current), entriesOf(saved)];
  const observedPrices = pricedBySteam(currentEntries, savedEntries);
  const chosen = (entry: Entry): unknown[] => fields.map(field =>
    field === "preorderPrice" && observedPrices.has(entry.gameName) ? null : entry[field] || null);
  return isDeepStrictEqual(currentEntries.map(chosen), savedEntries.map(chosen));
}
