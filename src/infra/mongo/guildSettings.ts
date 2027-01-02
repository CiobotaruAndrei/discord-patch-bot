import { sliceOf } from "../../shared/guildDomainSliceStore.js";
import { createGuildLanguages } from "../../shared/language/guildLanguage.js";

import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import { createExpiringMemory } from "../../shared/expiringMemory.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import type { GuildSettingsEventBus } from "./guildSettingsEventBus.js";

interface GuildSettingsModelLike {
  findById: (id: string) => { lean: () => Promise<(GuildSettings & Record<string, unknown>) | null> };
}

interface GuildSliceModelLike {
  findById: (id: string) => { lean: () => Promise<Record<string, unknown> | null> };
}

export interface GuildSliceSource {
  domain: string;
  fields: readonly string[];
  model: GuildSliceModelLike;
}

interface GuildSettingsContext {
  env: Pick<RuntimeEnv, "GUILD_CACHE_TTL_MS" | "GUILD_CACHE_MAX_SIZE">;
  GuildModel: GuildSettingsModelLike;
  guildSettingsBus: GuildSettingsEventBus;
  guildSlices: readonly GuildSliceSource[];
}

export function createGuildSettings({ env, GuildModel, guildSettingsBus, guildSlices = [] }: GuildSettingsContext) {
  const guildSettingsCache = createExpiringMemory<GuildSettings | null>({ ttlMs: () => env.GUILD_CACHE_TTL_MS, maxEntries: env.GUILD_CACHE_MAX_SIZE });
  const guildLanguages = createGuildLanguages(getGuildSettings);
  let guildCacheGeneration = 0;

  async function loadWithSlices(guildId: string): Promise<(GuildSettings & Record<string, unknown>) | null> {
    const [guild, ...owned] = await Promise.all([
      GuildModel.findById(guildId).lean(),
      ...guildSlices.map(source => source.model.findById(guildId).lean())
    ]);
    if (!guild && owned.every(document => !document)) return null;
    const settings: GuildSettings & Record<string, unknown> = { ...guild, _id: guildId };
    for (const [index, { fields }] of guildSlices.entries()) Object.assign(settings, sliceOf(fields, owned[index] ?? null));
    return settings;
  }

  async function getGuildSettings(guildId: string): Promise<GuildSettings | null> {
    const cached = guildSettingsCache.get(guildId);
    if (cached !== undefined) return cached;
    const generationBeforeLoad = guildCacheGeneration;
    const fresh = await loadWithSlices(guildId);
    if (guildCacheGeneration !== generationBeforeLoad) {
      return fresh;
    }
    guildLanguages.remember(guildId, fresh?.language);
    guildSettingsCache.set(guildId, fresh);
    return fresh;
  }

  function invalidateGuildCache(guildId: string): void {
    guildCacheGeneration += 1;
    guildSettingsCache.delete(guildId);
    guildLanguages.expire(guildId);
  }

  guildSettingsBus.subscribe(invalidateGuildCache);

  return { getGuildSettings, guildLanguages, invalidateGuildCache, cleanGuildCache: guildSettingsCache.sweep, getGuildCacheSize: guildSettingsCache.size };
}
