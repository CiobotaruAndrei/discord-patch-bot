import { normalizePendingDiscountArray, normalizePendingUpdateArray } from "../features/notification-cycle/pendingQueueNormalization.js";
import { pathToFileURL as __pathToFileURL } from "node:url";
import type { ConcurrentRunResult } from "../shared/concurrencyPort.js";

"use strict";

import { createUpdateNotificationService } from "../features/update-notifications/updateNotificationService.js";
import { createDiscountNotificationService } from "../features/discount-notifications/discountNotificationService.js";
import type { GameConfig } from "../config/configTypes.js";
import type { GuildSettings } from "../features/guild-config/guildSettingsTypes.js";
import type { DealInfo } from "../sources/sourceTypes.js";
import { decodePendingDiscountSnapshot, decodeUpdateFetchSnapshot } from "../sources/fetchSnapshotDecoding.js";
import { recordOf } from "../shared/unknownValues.js";

type UpdateDeps = Parameters<typeof createUpdateNotificationService>[0];
type DiscountDeps = Parameters<typeof createDiscountNotificationService>[0];
type GuildModelDep = UpdateDeps["GuildModel"];

function benchmarkGuildModel(counters: Counters, guilds: Array<GuildSettings & Record<string, unknown>>): GuildModelDep {
  return {
    find: () => ({ lean: async (): Promise<Array<GuildSettings & Record<string, unknown>>> => guilds }),
    updateOne: async () => { counters.mongoWrites++; return { matchedCount: 1, modifiedCount: 1 }; }
  };
}

interface Counters {
  discordSends: number;
  mongoWrites: number;
  fetches: number;
}

export interface FlowMetrics {
  durationMs: number;
  discordSends: number;
  mongoWrites: number;
  fetches: number;
}

export interface BenchmarkRow {
  guilds: number;
  updates: FlowMetrics;
  discounts: FlowMetrics;
}

interface BenchmarkOptions {
  gamesPerCycle?: number;
}

async function runConcurrent<T>(items: T[], concurrency: number, fn: (item: T, idx: number) => unknown | Promise<unknown>): Promise<ConcurrentRunResult<T>> {
  let cursor = 0;
  let processed = 0;
  const errors: ConcurrentRunResult<T>["errors"] = [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const workers = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      try {
        await fn(items[idx], idx);
        processed++;
      } catch (error) {
        errors.push({ index: idx, item: items[idx], error });
      }
    }
  });
  await Promise.all(workers);
  return { processed, errors };
}

function entriesFrom(map: Map<string, unknown> | Record<string, unknown> | undefined): Array<[string, unknown]> {
  if (map instanceof Map) return Array.from(map.entries());
  if (map && typeof map === "object") return Object.entries(map);
  return [];
}

function benchmarkDeadLetterModel(counters: Counters): UpdateDeps["GuildDeadLetterModel"] {
  return {
    insertMany: async docs => { counters.mongoWrites++; return docs; },
    find: () => {
      const chain = { sort: () => chain, skip: () => chain, limit: () => chain, lean: async () => [] };
      return chain;
    },
    deleteMany: async () => ({ deletedCount: 0 })
  };
}

function makeUpdateDeps(counters: Counters, guilds: Array<GuildSettings & Record<string, unknown>> = []): UpdateDeps {
  const channel = { id: "chan", send: async () => { counters.discordSends++; return { id: "m" }; } };
  return {
    GuildModel: benchmarkGuildModel(counters, guilds),
    GuildDeadLetterModel: benchmarkDeadLetterModel(counters),
    logger: () => undefined,
    runConcurrent,
    resolveOutboundChannel: async () => ({ channel, abort: false }),
    claimSeenUpdate: async () => { counters.mongoWrites++; return { matchedCount: 1, modifiedCount: 1 }; },
    rollbackSeenUpdate: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    seedSeenUpdates: async () => undefined,
    loadSeenUpdates: async () => [],
    setSeenHashVersion: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    disableUpdatesForChannelError: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    isPermanentDiscordError: () => false,
    transientErrorMessage: (err: unknown) => String(err),
    normalizePendingUpdateArray,
    toEntries: entriesFrom,
    rotateAfter: <T>(arr: T[], lastSeen: T | null): T[] => {
      if (lastSeen == null) return arr;
      const idx = arr.indexOf(lastSeen);
      if (idx === -1) return arr;
      return [...arr.slice(idx + 1), ...arr.slice(0, idx + 1)];
    },
    mapToObject: <V>(m: Map<string, V>): Record<string, V> => Object.fromEntries(m.entries()),
    getLatestForAllGames: async (games: readonly GameConfig[]) => {
      counters.fetches += games.length;
      return games.map(game => ({ game, latest: { id: `u-${game.key}`, title: "patch", link: "", excerpt: "", fullText: "", image: null, thumbnail: null, timestamp: "" }, error: null }));
    },
    decodeUpdateFetchSnapshot,
    setUpdatesCache: () => undefined,
    buildUpdateEmbed: () => ({}),
    sleepIfPositive: async () => undefined,
    PENDING_UPDATE_MAX_AGE_MS: 86_400_000,
    PENDING_UPDATE_MAX_ATTEMPTS: 5,
    PENDING_UPDATES_PER_GAME_LIMIT: 10,
    MAX_UPDATES_PER_CYCLE: 5,
    DISCORD_SEND_DELAY_MS: 0,
    GUILD_PROCESS_CONCURRENCY: 3
  };
}

function makeDiscountDeps(counters: Counters, guilds: Array<GuildSettings & Record<string, unknown>> = []): DiscountDeps {
  const channel = { id: "chan", send: async () => { counters.discordSends++; return { id: "m" }; } };
  return {
    GuildModel: benchmarkGuildModel(counters, guilds),
    GuildDeadLetterModel: benchmarkDeadLetterModel(counters),
    logger: () => undefined,
    runConcurrent,
    resolveOutboundChannel: async () => ({ channel, abort: false }),
    claimSeenDiscount: async () => { counters.mongoWrites++; return { matchedCount: 1, modifiedCount: 1 }; },
    rollbackSeenDiscount: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    loadSeenDiscountHashes: async () => [],
    seedSeenDiscounts: async () => undefined,
    setSeenHashVersion: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    disableDiscountsForChannelError: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    isPermanentDiscordError: () => false,
    transientErrorMessage: (err: unknown) => String(err),
    normalizePendingDiscountArray,
    decodePendingDiscountSnapshot,
    normalizeCurrencyKey: (currency: unknown) => String(currency || "USD").toUpperCase(),
    dealPassesFilters: () => true,
    dealHash: (deal: unknown) => String(recordOf(deal).id || "h"),
    fetchSteamAppPrices: async () => [],
    fetchDeals: async () => { counters.fetches++; return Array.from({ length: 8 }, (_, i) => ({ id: `d${i}` })) as DealInfo[]; },
    getDealsCacheData: () => null,
    setDealsCache: () => undefined,
    enrichDealData: async (deal: DealInfo) => deal,
    readDealPriceHistory: async () => [],
    buildDealEmbed: () => ({}),
    sleepIfPositive: async () => undefined,
    processGuildPriceAlerts: async () => undefined,
    DEFAULT_CURRENCY: "USD",
    DEALS_HISTORY_LIMIT: 300,
    PENDING_DISCOUNT_MAX_ATTEMPTS: 10,
    PENDING_DISCOUNT_GRACE_CYCLES: 3,
    PENDING_DISCOUNTS_LIMIT: 200,
    MAX_DEALS_PER_CYCLE: 8,
    DISCORD_SEND_DELAY_MS: 0,
    GUILD_PROCESS_CONCURRENCY: 3
  };
}

function makeUpdateGuilds(count: number): Array<GuildSettings & Record<string, unknown>> {
  return Array.from({ length: count }, (_, i) => ({
    _id: `g${i}`, subscribed: true, notificationChannelId: `chan-${i}`, seenHashVersionUpdates: 2,
    seen: {}, pendingUpdates: {}, enabledGames: []
  } as GuildSettings & Record<string, unknown>));
}

function makeDiscountGuilds(count: number): Array<GuildSettings & Record<string, unknown>> {
  return Array.from({ length: count }, (_, i) => ({
    _id: `g${i}`, discountsSubscribed: true, discountChannelId: `chan-${i}`, seenHashVersionDiscounts: 2,
    seenDiscounts: [], pendingDiscounts: [], currency: "USD"
  } as GuildSettings & Record<string, unknown>));
}

async function measureFlow(run: () => Promise<void>, counters: Counters): Promise<FlowMetrics> {
  counters.discordSends = 0;
  counters.mongoWrites = 0;
  counters.fetches = 0;
  const start = Date.now();
  await run();
  return {
    durationMs: Date.now() - start,
    discordSends: counters.discordSends,
    mongoWrites: counters.mongoWrites,
    fetches: counters.fetches
  };
}

export async function runNotificationBenchmark(
  guildCounts: number[],
  options: BenchmarkOptions = {}
): Promise<BenchmarkRow[]> {
  const gamesPerCycle = options.gamesPerCycle ?? 8;
  const games = Array.from({ length: gamesPerCycle }, (_, i) => ({ key: `game${i}`, name: `Game ${i}` }));
  const rows: BenchmarkRow[] = [];

  for (const guilds of guildCounts) {
    const updateCounters: Counters = { discordSends: 0, mongoWrites: 0, fetches: 0 };
    const updateDeps = makeUpdateDeps(updateCounters, makeUpdateGuilds(guilds));
    const updateService = createUpdateNotificationService(updateDeps);
    const updates = await measureFlow(() => updateService.checkForUpdates({ channels: { fetch: async () => null } }, games), updateCounters);

    const discountCounters: Counters = { discordSends: 0, mongoWrites: 0, fetches: 0 };
    const discountDeps = makeDiscountDeps(discountCounters, makeDiscountGuilds(guilds));
    const discountService = createDiscountNotificationService(discountDeps);
    const discounts = await measureFlow(() => discountService.checkForDiscounts({ channels: { fetch: async () => null } }), discountCounters);

    rows.push({ guilds, updates, discounts });
  }
  return rows;
}

function formatTable(rows: BenchmarkRow[]): string {
  const header = "guilds | flow      | durationMs | discordSends | mongoWrites | fetches";
  const lines = [header, "-".repeat(header.length)];
  for (const row of rows) {
    lines.push(`${String(row.guilds).padStart(6)} | updates   | ${String(row.updates.durationMs).padStart(10)} | ${String(row.updates.discordSends).padStart(12)} | ${String(row.updates.mongoWrites).padStart(11)} | ${String(row.updates.fetches).padStart(7)}`);
    lines.push(`${String(row.guilds).padStart(6)} | discounts | ${String(row.discounts.durationMs).padStart(10)} | ${String(row.discounts.discordSends).padStart(12)} | ${String(row.discounts.mongoWrites).padStart(11)} | ${String(row.discounts.fetches).padStart(7)}`);
  }
  return lines.join("\n");
}

if (process.argv[1] !== undefined && __pathToFileURL(process.argv[1]).href === import.meta.url) {
  const counts = (process.env.BENCHMARK_GUILDS || "100,500,1000")
    .split(",").map(value => parseInt(value.trim(), 10)).filter(value => Number.isFinite(value) && value > 0);
  runNotificationBenchmark(counts).then(rows => {
    console.log(formatTable(rows));
  }).catch((err: unknown) => {
    console.error("benchmark failed", err);
    process.exitCode = 1;
  });
}
