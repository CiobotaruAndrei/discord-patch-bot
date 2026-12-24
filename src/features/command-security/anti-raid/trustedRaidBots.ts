import type { GuildConfigWriteModelLike } from "../../guild-config/guildConfigRepository.js";

export const MAX_TRUSTED_RAID_BOTS = 25;

export interface TrustedRaidBotSettings {
  antiRaidTrustedBotIds?: readonly string[] | null;
}

export function trustedRaidBotIds(settings: TrustedRaidBotSettings | null | undefined): readonly string[] {
  return settings?.antiRaidTrustedBotIds ?? [];
}

export async function trustRaidBot(model: GuildConfigWriteModelLike, guildId: string, botId: string): Promise<void> {
  await model.updateOne({ _id: guildId }, { $addToSet: { antiRaidTrustedBotIds: botId } }, { upsert: true });
}

export async function distrustRaidBot(model: GuildConfigWriteModelLike, guildId: string, botId: string): Promise<void> {
  await model.updateOne({ _id: guildId }, { $pull: { antiRaidTrustedBotIds: botId } });
}
