"use strict";

import type { GameConfig } from "../../config/configTypes.js";
import type { GuildSettings } from "./guildSettingsTypes.js";

export const MAX_ALIASES_PER_GAME = 25;
export const MAX_TOTAL_GAME_ALIASES = 200;

export function normalizeGameAlias(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().toLocaleLowerCase("ro-RO").slice(0, 100);
}

export function countTotalGameAliases(record: Record<string, string[]>): number {
  return Object.values(record).reduce((total, aliases) => total + aliases.length, 0);
}

export function gameAliasRecord(value: GuildSettings["gameAliases"]): Record<string, string[]> {
  const entries = value instanceof Map ? Array.from(value.entries()) : Object.entries(value || {});
  const record: Record<string, string[]> = {};
  for (const [gameKey, aliases] of entries) {
    const clean = Array.isArray(aliases) ? Array.from(new Set(aliases.map(normalizeGameAlias).filter(Boolean))) : [];
    if (clean.length) record[String(gameKey)] = clean;
  }
  return record;
}

export function mergeGuildGameAliases(games: readonly GameConfig[], settings: GuildSettings | null): readonly GameConfig[] {
  const aliases = gameAliasRecord(settings?.gameAliases);
  return games.map(game => ({
    ...game,
    aliases: Array.from(new Set([...(game.aliases || []), ...(aliases[game.key] || [])]))
  }));
}

export function aliasOwner(alias: string, games: readonly GameConfig[], dynamic: Record<string, string[]>): string | null {
  const normalized = normalizeGameAlias(alias);
  for (const game of games) {
    const candidates = [game.key, game.name, ...(game.aliases || []), ...(dynamic[game.key] || [])].map(normalizeGameAlias);
    if (candidates.includes(normalized)) return game.key;
  }
  return null;
}
