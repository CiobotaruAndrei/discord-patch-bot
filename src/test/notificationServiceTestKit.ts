import { toEntries } from "../domain/deals/filtersCore.js";
import { normalizePendingDiscountArray, normalizePendingUpdateArray } from "../features/notification-cycle/pendingQueueNormalization.js";
import { createUpdateNotificationService } from "../features/update-notifications/updateNotificationService.js";
import { recordOf, textOf } from "../shared/unknownValues.js";
import type { ConcurrentRunResult } from "../shared/concurrencyPort.js";

import { decodeUpdateFetchSnapshot as _vUpd, decodePendingDiscountSnapshot as _vDisc } from "../sources/fetchSnapshotDecoding.js";
import type { GuildDeadLetterRecord } from "../features/dead-letters/deadLetterRepository.js";
import { createDiscountNotificationService } from "../features/discount-notifications/discountNotificationService.js";
import type { GameConfig } from "../config/configTypes.js";
import type { DealInfo, NormalizedUpdate } from "../sources/sourceTypes.js";
import { makeNotificationDiscordClient } from "./typedTestBuilders.js";
import { noneQueued } from "./outboundChannelTestKit.js";
import { requiredText } from "./requiredValues.js";

export type UpdateDeps = Parameters<typeof createUpdateNotificationService>[0];
type DiscountDeps = Parameters<typeof createDiscountNotificationService>[0];
type UpdateService = ReturnType<typeof createUpdateNotificationService>;
type DiscountService = ReturnType<typeof createDiscountNotificationService>;
export type UpdateGuild = Parameters<UpdateService["processGuildUpdates"]>[1];
export type UpdateResults = Parameters<UpdateService["processGuildUpdates"]>[2];
export type DiscountGuild = Parameters<DiscountService["processGuildDiscounts"]>[1];
export type DiscountDeals = Parameters<DiscountService["processGuildDiscounts"]>[2];
export type SentPayload = { embeds?: unknown; content?: string };


export function normalizedUpdate(fields: Partial<NormalizedUpdate> & { id: string }): NormalizedUpdate {
  return { title: "", link: "", excerpt: "", fullText: "", image: null, thumbnail: null, timestamp: "", ...fields };
}

export const noopDiscordClient = makeNotificationDiscordClient();

export function createDeadLetterCollection(deadLetterDocs: GuildDeadLetterRecord[] = []) {
  return {
    insertMany: async (batch: GuildDeadLetterRecord[]) => { for (const doc of batch) deadLetterDocs.push(doc); return batch; },
    find: () => {
      const chain = { sort: () => chain, skip: () => chain, limit: () => chain, lean: async () => [] };
      return chain;
    },
    deleteMany: async () => ({ deletedCount: 0 })
  };
}

function messageOf(value: unknown): string {
  return value && typeof value === "object" && "message" in value
    ? requiredText((value as { message?: unknown }).message || value)
    : requiredText(value);
}

export function makeUpdateDeps(overrides: Partial<UpdateDeps> = {}) {
  const updateOneCalls: Array<{ filter: unknown; update: unknown }> = [];
  const deadLetterDocs: GuildDeadLetterRecord[] = [];
  const sentPayloads: SentPayload[] = [];
  const marked: Array<{ guildId: string; gameKey: string; updateId: string }> = [];
  const channel = {
    id: "channel-1",
    alreadyQueued: noneQueued,
    send: async (payload: SentPayload) => { sentPayloads.push(payload); return { id: "msg-1" }; }
  };
  const deps: UpdateDeps = {
    GuildModel: {
      find: () => ({ lean: async () => [] }),
      updateOne: async (filter: unknown, update: unknown) => {
        updateOneCalls.push({ filter, update });
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    GuildDeadLetterModel: createDeadLetterCollection(deadLetterDocs),
    logger: () => undefined,
    runConcurrent: async <T>(items: T[], _c: number, fn: (item: T, index: number) => unknown) => {
      let processed = 0;
      const errors: ConcurrentRunResult<T>["errors"] = [];
      for (const [index, it] of items.entries()) {
        try { await fn(it, index); processed++; } catch (error) { errors.push({ index, item: it, error }); }
      }
      return { processed, errors };
    },
    resolveOutboundChannel: async () => ({ channel, abort: false }),
    canAnnounceUpdate: async () => true,
    disableUpdatesForChannelError: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    seedSeenUpdates: async (guildId, entries) => { for (const { gameKey, updateId } of entries) marked.push({ guildId, gameKey, updateId }); },
    loadSeenUpdates: async () => [],
    setSeenHashVersion: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    transientErrorMessage: messageOf,
    normalizePendingUpdateArray,
    toEntries,
    rotateAfter: <T>(keys: T[], lastKey: T | null): T[] => {
      if (!lastKey) return keys;
      const idx = keys.indexOf(lastKey);
      if (idx === -1) return keys;
      return [...keys.slice(idx + 1), ...keys.slice(0, idx + 1)];
    },
    mapToObject: <V>(m: Map<string, V>): Record<string, V> => Object.fromEntries(m.entries()),
    getLatestForAllGames: async (games: readonly GameConfig[]) => games.map(game => ({ game, latest: { id: `u-${game.key}`, title: "", link: "", excerpt: "", fullText: "", image: null, thumbnail: null, timestamp: "" }, error: null })),
    decodeUpdateFetchSnapshot: _vUpd,
    setUpdatesCache: () => undefined,
    persistFetchSnapshot: async () => undefined,
    loadFetchSnapshot: async () => null,
    buildUpdateEmbed: (name: string) => ({ title: name }),
    PENDING_UPDATE_MAX_AGE_MS: 86_400_000,
    PENDING_UPDATE_MAX_ATTEMPTS: 5,
    PENDING_UPDATES_PER_GAME_LIMIT: 10,
    MAX_UPDATES_PER_CYCLE: 5,
    GUILD_PROCESS_CONCURRENCY: 1,
    ...overrides
  };
  return { deps, updateOneCalls, deadLetterDocs, sentPayloads, marked, channel };
}

export function makeDiscountDeps(overrides: Partial<DiscountDeps> = {}) {
  const updateOneCalls: Array<{ filter: unknown; update: unknown }> = [];
  const deadLetterDocs: GuildDeadLetterRecord[] = [];
  const sentPayloads: SentPayload[] = [];
  const marked: string[] = [];
  const channel = {
    id: "channel-d",
    alreadyQueued: noneQueued,
    send: async (payload: SentPayload) => { sentPayloads.push(payload); return { id: "msg-1" }; }
  };
  const deps: DiscountDeps = {
    GuildModel: {
      find: () => ({ lean: async () => [] }),
      updateOne: async (filter: unknown, update: unknown) => {
        updateOneCalls.push({ filter, update });
        return { matchedCount: 1, modifiedCount: 1 };
      }
    },
    GuildDeadLetterModel: createDeadLetterCollection(deadLetterDocs),
    logger: () => undefined,
    runConcurrent: async <T>(items: T[], _c: number, fn: (item: T, index: number) => unknown) => {
      let processed = 0;
      const errors: ConcurrentRunResult<T>["errors"] = [];
      for (const [index, it] of items.entries()) {
        try { await fn(it, index); processed++; } catch (error) { errors.push({ index, item: it, error }); }
      }
      return { processed, errors };
    },
    resolveOutboundChannel: async () => ({ channel, abort: false }),
    canAnnounceDiscount: async () => true,
    loadSeenDiscountHashes: async () => [],
    seedSeenDiscounts: async (_guildId, hashes) => { marked.push(...hashes); },
    setSeenHashVersion: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    disableDiscountsForChannelError: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    transientErrorMessage: messageOf,
    normalizePendingDiscountArray,
    decodePendingDiscountSnapshot: _vDisc,
    normalizeCurrencyKey: (currency: unknown) => requiredText(currency || "USD").toUpperCase(),
    dealPassesFilters: () => true,
    dealHash: (deal: unknown) => textOf(recordOf(deal).id) || "h",
    fetchDeals: async () => [{ id: "d1" }],
    fetchSteamAppPrices: async () => [],
    getDealsCacheData: () => null,
    setDealsCache: () => undefined,
    persistFetchSnapshot: async () => undefined,
    loadFetchSnapshot: async () => null,
    enrichDealData: async (deal: DealInfo) => deal,
    readDealPriceHistory: async () => [],
    buildDealEmbed: (deal: DealInfo) => ({ deal: deal.id }),
    processGuildPriceAlerts: async () => undefined,
    DEFAULT_CURRENCY: "USD",
    DEALS_HISTORY_LIMIT: 300,
    PENDING_DISCOUNT_MAX_ATTEMPTS: 5,
    PENDING_DISCOUNT_GRACE_CYCLES: 3,
    PENDING_DISCOUNTS_LIMIT: 50,
    MAX_DEALS_PER_CYCLE: 8,
    GUILD_PROCESS_CONCURRENCY: 1,
    ...overrides
  };
  return { deps, updateOneCalls, deadLetterDocs, sentPayloads, marked, channel };
}
