"use strict";

import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { PendingUpdate } from "../guild-config/notificationSettingsTypes.js";
import type { FetchResult } from "../../sources/sourceTypes.js";
import { timeNow } from "../../shared/clock.js";

export type { PendingUpdate };

const DIGEST_UPDATES_PER_GAME = 30;

export type UpdateFetchResult = FetchResult;

export interface BuildPendingUpdatesQueueDeps {
  normalizePendingUpdateArray: (arr: unknown) => PendingUpdate[];
  toEntries: (map: Map<string, unknown> | Record<string, unknown> | undefined) => Array<[string, unknown]>;
  PENDING_UPDATE_MAX_AGE_MS: number;
  PENDING_UPDATE_MAX_ATTEMPTS: number;
  PENDING_UPDATES_PER_GAME_LIMIT: number;
  digestMaxAgeMs?: number | null;
}

export interface BuildPendingUpdatesQueueInput {
  guild: GuildSettings;
  latestResults: UpdateFetchResult[];
  now?: number;
}

export interface BuildPendingUpdatesQueueResult {
  pendingByGame: Map<string, PendingUpdate[]>;
  resultByGameKey: Map<string, UpdateFetchResult>;
  enabledSet: Set<string> | null;
}

export function buildPendingUpdatesQueue(
  deps: BuildPendingUpdatesQueueDeps,
  input: BuildPendingUpdatesQueueInput
): BuildPendingUpdatesQueueResult {
  const {
    normalizePendingUpdateArray, toEntries,
    PENDING_UPDATE_MAX_AGE_MS, PENDING_UPDATE_MAX_ATTEMPTS,
    PENDING_UPDATES_PER_GAME_LIMIT
  } = deps;
  const { guild, latestResults } = input;
  const now = input.now ?? timeNow();
  const digestMaxAgeMs = deps.digestMaxAgeMs ?? null;

  function expired(item: PendingUpdate): boolean {
    if (digestMaxAgeMs !== null) return now - new Date(item.createdAt ?? now).getTime() > Math.max(PENDING_UPDATE_MAX_AGE_MS, digestMaxAgeMs);
    return now - new Date(item.heldForDigestAt ?? item.createdAt ?? now).getTime() > PENDING_UPDATE_MAX_AGE_MS;
  }

  function withinLimit(queue: PendingUpdate[]): PendingUpdate[] {
    const heldForDigest = digestMaxAgeMs !== null || queue.some(item => item.heldForDigestAt);
    return queue.slice(-(heldForDigest ? Math.max(PENDING_UPDATES_PER_GAME_LIMIT, DIGEST_UPDATES_PER_GAME) : PENDING_UPDATES_PER_GAME_LIMIT));
  }

  const resultByGameKey = new Map<string, UpdateFetchResult>();
  for (const result of latestResults) {
    if (result?.game?.key) resultByGameKey.set(result.game.key, result);
  }

  const enabledGames = Array.isArray(guild.enabledGames) ? guild.enabledGames : [];
  const hasGameFilter = enabledGames.length > 0;
  const enabledSet = hasGameFilter ? new Set(enabledGames) : null;

  const pendingByGame = new Map<string, PendingUpdate[]>();
  for (const [gameKey, arr] of toEntries(guild.pendingUpdates)) {
    if (enabledSet && !enabledSet.has(gameKey)) continue;
    const cleaned = withinLimit(normalizePendingUpdateArray(arr).filter(item => !expired(item) && (item.attempts ?? 0) < PENDING_UPDATE_MAX_ATTEMPTS));
    if (cleaned.length) pendingByGame.set(gameKey, cleaned);
  }

  for (const result of latestResults) {
    const latest = result?.latest;
    if (!result?.game?.key || !latest) continue;
    const gameKey = result.game.key;
    if (enabledSet && !enabledSet.has(gameKey)) continue;
    const queue = pendingByGame.get(gameKey) || [];
    if (!queue.some(item => item.id === latest.id)) {
      queue.push(...normalizePendingUpdateArray([{ ...latest, createdAt: new Date(now), attempts: 0 }]));
      pendingByGame.set(gameKey, withinLimit(queue));
    }
  }

  return { pendingByGame, resultByGameKey, enabledSet };
}
