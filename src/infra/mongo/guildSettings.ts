import { timeNow } from "../../shared/clock.js";
import { sliceOf } from "../../shared/guildDomainSliceStore.js";
import { createGuildLanguages } from "../../shared/language/guildLanguage.js";

import type { RuntimeEnv } from "../../config/runtimeEnvTypes.js";
import type { CacheEntry } from "../../features/command-cache/commandCacheTypes.js";
import type { GuildSettings } from "../../features/guild-config/guildSettingsTypes.js";
import type { GuildSettingsEventBus } from "./guildSettingsEventBus.js";

interface GuildSettingsModelLike {
  findById(id: string): { lean(): Promise<(GuildSettings & Record<string, unknown>) | null> };
}

interface GuildSliceModelLike {
  findById(id: string): { lean(): Promise<Record<string, unknown> | null> };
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
  guildSlices?: readonly GuildSliceSource[];
}

export function createGuildSettings({ env, GuildModel, guildSettingsBus, guildSlices = [] }: GuildSettingsContext) {
  const guildSettingsCache = new Map<string, CacheEntry<GuildSettings | null>>();
  const guildLanguages = createGuildLanguages(getGuildSettings);
  let guildCacheGeneration = 0;

  function touchEntry(guildId: string, entry: CacheEntry<GuildSettings | null>): void {
    guildSettingsCache.delete(guildId);
    guildSettingsCache.set(guildId, entry);
  }

  function evictOldestUntilUnderCap(): void {
    const cap = env.GUILD_CACHE_MAX_SIZE;
    while (guildSettingsCache.size > cap) {
      const oldest = guildSettingsCache.keys().next().value;
      if (oldest === undefined) break;
      guildSettingsCache.delete(oldest);
    }
  }

  async function loadWithSlices(guildId: string): Promise<(GuildSettings & Record<string, unknown>) | null> {
    const [guild, ...owned] = await Promise.all([
      GuildModel.findById(guildId).lean(),
      ...guildSlices.map(source => source.model.findById(guildId).lean())
    ]);
    if (!guild && owned.every(document => !document)) return null;
    const settings: GuildSettings & Record<string, unknown> = { ...guild, _id: guildId };
    for (const [index, { fields }] of guildSlices.entries()) Object.assign(settings, sliceOf(fields, owned[index]));
    return settings;
  }

  async function getGuildSettings(guildId: string): Promise<GuildSettings | null> {
    const now = timeNow();
    const cached = guildSettingsCache.get(guildId);
    if (cached && cached.expiresAt > now) {
      touchEntry(guildId, cached);
      return cached.data;
    }
    const generationBeforeLoad = guildCacheGeneration;
    const fresh = await loadWithSlices(guildId);
    if (guildCacheGeneration !== generationBeforeLoad) {
      return fresh;
    }
    guildLanguages.remember(guildId, fresh?.language);
    const entry = { data: fresh, expiresAt: now + env.GUILD_CACHE_TTL_MS };
    guildSettingsCache.delete(guildId);
    guildSettingsCache.set(guildId, entry);
    evictOldestUntilUnderCap();
    return fresh;
  }

  function invalidateGuildCache(guildId: string): void {
    guildCacheGeneration += 1;
    guildSettingsCache.delete(guildId);
    guildLanguages.expire(guildId);
  }

  function cleanGuildCache(): void {
    const now = timeNow();
    for (const [key, value] of guildSettingsCache.entries()) {
      if (value.expiresAt < now) guildSettingsCache.delete(key);
    }
    evictOldestUntilUnderCap();
  }

  function getGuildCacheSize(): number {
    return guildSettingsCache.size;
  }

  guildSettingsBus.subscribe(invalidateGuildCache);

  return { getGuildSettings, guildLanguages, invalidateGuildCache, cleanGuildCache, getGuildCacheSize };
}
