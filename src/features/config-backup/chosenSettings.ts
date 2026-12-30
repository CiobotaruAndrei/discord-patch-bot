import type { GuildConfigurationSettings } from "../guild-config/guildSettingsTypes.js";
import { listOf, recordOf } from "../../shared/unknownValues.js";

const CHOSEN_BY_ADMIN: Partial<Record<keyof GuildConfigurationSettings, readonly string[]>> = {
  youtubeChannels: ["channelId"],
  priceAlerts: ["gameKey", "threshold", "currency"],
  futureReleaseGames: ["gameName", "manualReleaseDate"]
};

export function chosenSetting(key: keyof GuildConfigurationSettings, value: unknown): unknown {
  const fields = CHOSEN_BY_ADMIN[key];
  if (!fields || !Array.isArray(value)) return value ?? null;
  return listOf(value).map(recordOf).map(entry => fields.map(field => entry[field] ?? null));
}
