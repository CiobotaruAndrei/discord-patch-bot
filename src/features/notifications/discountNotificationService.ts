"use strict";

import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { RunConcurrent } from "../../shared/concurrencyPort.js";
import type { GuildSettings } from "../guild-config/guildSettingsTypes.js";
import type { NotificationMode, PendingDiscount, PriceAlertRule } from "./notificationTypes.js";
import type { DealInfo, ValidatedDealInfo } from "../../sources/sourceTypes.js";
type MongoUpdate = Record<string, unknown>;
import { buildDeadLetterEntry, DeadLetterEntry } from "./deadLetter.js";
import type { NotificationEmbed } from "./notificationTypes.js";
import type { DeadLetterModelLike } from "./deadLetterRepository.js";
import type { NotificationDiscordClient, ResolveOutboundChannelResult } from "./outboundChannel.js";
import { baselinedDiscountStores, confirmedDiscountStores, DISCOUNT_STORES, missingDiscountStores, steamDealsMissing } from "./discountRebaseline.js";
import { planActiveGameBaseline } from "./activeGameBaseline.js";
import { HASH_VERSION } from "../../native/fuzzy.js";

import { deliversByDigest } from "./dailyDigestSchedule.js";
import { persistGuildCycleState } from "./notificationCycleRepository.js";
import { buildDealsHashIndex, planDiscountFailure, planPendingDiscounts } from "./discountNotificationPlanner.js";
import type { ReportRollbackFailure } from "./rollbackReporter.js";
import { loadNotificationFeed } from "./notificationFeedLoader.js";
import { dealActionRows } from "../personal-alerts/dealActionRow.js";
import { withLowestSeenPrice, type DealPricePoint } from "../game-info/dealPriceHistoryService.js";
import { runGuildNotificationCycle, type NotificationCycleEnvironment } from "./notificationCycle.js";
import { cronContextFor, subscriptionFilterFor, type NotificationKind } from "../../shared/notificationKinds.js";
import { inLanguage } from "../../shared/language/botLanguage.js";

const NOTIFICATION_KIND: NotificationKind = "discount";
const CRON_CONTEXT = cronContextFor(NOTIFICATION_KIND);
const DISCORD_ACTION_ROWS_PER_MESSAGE = 5;
const SNAPSHOT_FALLBACK_MAX_AGE_MS = 60 * 60 * 1000;

type Logger = (level: string, context: string, msg: string, meta?: unknown) => void;

type MongoWriteResult = WriteCounts;

interface GuildModelLike {
  find(filter: Record<string, unknown>): { lean(): Promise<Array<GuildSettings>> };
  updateOne(filter: Record<string, unknown>, update: MongoUpdate): Promise<MongoWriteResult>;
}


type ResolveOutboundChannel = (opts: {
  client: NotificationDiscordClient;
  guild: GuildSettings;
  channelId: string | null | undefined;
  context: string;
  disableFn: (guildId: string, channelId: string, message: string) => Promise<MongoWriteResult>;
}) => Promise<ResolveOutboundChannelResult>;

export interface DiscountNotificationServiceDeps {
  GuildModel: GuildModelLike;
  GuildDeadLetterModel: Pick<DeadLetterModelLike, "insertMany" | "find" | "deleteMany">;
  logger: Logger;
  runConcurrent: RunConcurrent;
  resolveOutboundChannel: ResolveOutboundChannel;

  claimSeenDiscount: (guildId: string, channelId: string, hash: string) => Promise<MongoWriteResult>;
  rollbackSeenDiscount: (guildId: string, hash: string) => Promise<MongoWriteResult>;
  loadSeenDiscountHashes: (guildId: string, candidateHashes?: string[]) => Promise<string[]>;
  seedSeenDiscounts: (guildId: string, hashes: string[]) => Promise<void>;
  setSeenHashVersion: (guildId: string, field: "seenHashVersionUpdates" | "seenHashVersionDiscounts", version: number) => Promise<MongoWriteResult>;
  disableDiscountsForChannelError: (guildId: string, channelId: string, message: string) => Promise<MongoWriteResult>;
  reportRollbackFailure?: ReportRollbackFailure;

  isPermanentDiscordError: (err: unknown) => boolean;
  transientErrorMessage: (err: unknown) => string;

  normalizePendingDiscountArray: (arr: unknown) => PendingDiscount[];
  decodePendingDiscountSnapshot: (snapshot: unknown) => ValidatedDealInfo | null;
  normalizeCurrencyKey: (currency: unknown) => string;
  dealPassesFilters: (deal: DealInfo | null | undefined, guild: GuildSettings | null) => boolean;
  dealHash: (deal: DealInfo) => string;

  fetchDeals: (opts: { currency: string; fromCron?: boolean }) => Promise<DealInfo[]>;
  fetchSteamAppPrices: (appIds: readonly string[], currency: string) => Promise<DealInfo[]>;
  getDealsCacheData: (currency: string) => DealInfo[] | null;
  setDealsCache: (currency: string, deals: DealInfo[]) => void;
  persistFetchSnapshot?: (id: string, payload: unknown) => Promise<void>;
  loadFetchSnapshot?: (id: string) => Promise<{ payload: unknown; fetchedAt: Date } | null>;
  enrichDealData: (deal: DealInfo, currency: string) => Promise<DealInfo>;
  readDealPriceHistory: (deal: DealInfo, fallbackCurrency: string, since: Date) => Promise<DealPricePoint[]>;
  buildDealEmbed: (deal: DealInfo, mode: NotificationMode, currency: string) => NotificationEmbed;

  sleepIfPositive: (ms: number) => Promise<void>;
  processGuildPriceAlerts: ReturnType<typeof import("./priceAlertService.js").createPriceAlertService>["processGuildPriceAlerts"];

  DEFAULT_CURRENCY: string;
  DEALS_HISTORY_LIMIT: number;
  PENDING_DISCOUNT_MAX_ATTEMPTS: number;
  PENDING_DISCOUNT_GRACE_CYCLES: number;
  PENDING_DISCOUNTS_LIMIT: number;
  MAX_DEALS_PER_CYCLE: number;
  DISCORD_SEND_DELAY_MS: number;
  GUILD_PROCESS_CONCURRENCY: number;
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

async function settle<T>(task: () => Promise<T>): Promise<Settled<T>> {
  try {
    return { ok: true, value: await task() };
  } catch (error: unknown) {
    return { ok: false, error };
  }
}

export interface DiscountNotificationService {
  processGuildDiscounts: (client: NotificationDiscordClient, guild: GuildSettings, deals: DealInfo[]) => Promise<void>;
  checkForDiscounts: (client: NotificationDiscordClient, shouldAbort?: (() => boolean) | null) => Promise<void>;
}

export function createDiscountNotificationService(deps: DiscountNotificationServiceDeps): DiscountNotificationService {
  const {
    GuildModel, GuildDeadLetterModel, logger, runConcurrent, resolveOutboundChannel,
    claimSeenDiscount, rollbackSeenDiscount, loadSeenDiscountHashes, seedSeenDiscounts, setSeenHashVersion, disableDiscountsForChannelError, reportRollbackFailure,
    isPermanentDiscordError, transientErrorMessage,
    normalizePendingDiscountArray, decodePendingDiscountSnapshot,
    normalizeCurrencyKey, dealPassesFilters, dealHash,
    fetchDeals, fetchSteamAppPrices, getDealsCacheData, setDealsCache, persistFetchSnapshot, loadFetchSnapshot, enrichDealData, readDealPriceHistory, buildDealEmbed,
    sleepIfPositive, processGuildPriceAlerts,
    DEFAULT_CURRENCY, PENDING_DISCOUNT_MAX_ATTEMPTS, PENDING_DISCOUNT_GRACE_CYCLES,
    PENDING_DISCOUNTS_LIMIT, MAX_DEALS_PER_CYCLE, DISCORD_SEND_DELAY_MS,
    GUILD_PROCESS_CONCURRENCY
  } = deps;

  const cycleEnvironment: NotificationCycleEnvironment = {
    logger, isPermanentDiscordError, transientErrorMessage, sleepIfPositive, reportRollbackFailure,
    maxEmbedsPerMessage: DISCORD_ACTION_ROWS_PER_MESSAGE,
    sendDelayMs: DISCORD_SEND_DELAY_MS
  };

  const dealsHashIndexCache = new WeakMap<DealInfo[], ReturnType<typeof buildDealsHashIndex>>();

  function getDealsHashIndex(deals: DealInfo[]) {
    let cached = dealsHashIndexCache.get(deals);
    if (cached) return cached;
    cached = buildDealsHashIndex(deals, dealHash);
    dealsHashIndexCache.set(deals, cached);
    return cached;
  }

  async function processGuildDiscounts(client: NotificationDiscordClient, guild: GuildSettings, deals: DealInfo[]): Promise<void> {
    const { channel, abort } = await resolveOutboundChannel({
      client,
      guild,
      channelId: guild.discountChannelId,
      context: CRON_CONTEXT,
      disableFn: disableDiscountsForChannelError
    });
    if (abort) return;

    const { dealsByHash, orderedHashes } = getDealsHashIndex(deals);

    if (Number(guild.seenHashVersionDiscounts) !== HASH_VERSION) {
      if (steamDealsMissing(deals)) {
        logger("WARN", CRON_CONTEXT, `Linia de start a reducerilor pentru guild ${guild._id} asteapta raspunsul Steam; ciclul curent nu trimite notificari`);
        return;
      }
      if (orderedHashes.length) await seedSeenDiscounts(String(guild._id), orderedHashes);
      await GuildModel.updateOne({ _id: guild._id }, { $set: { discountsBaselinedStores: DISCOUNT_STORES.filter(store => confirmedDiscountStores(deals).has(store)) } });
      await setSeenHashVersion(String(guild._id), "seenHashVersionDiscounts", HASH_VERSION);
      logger("INFO", CRON_CONTEXT, `Re-baseline dedup reduceri pentru guild ${guild._id} (hashVersion -> ${HASH_VERSION}); ciclul curent nu trimite notificari`);
      return;
    }

    const oldPending = normalizePendingDiscountArray(guild.pendingDiscounts);
    const storeBaseline = planActiveGameBaseline(baselinedDiscountStores(guild.discountsBaselinedStores), DISCOUNT_STORES, confirmedDiscountStores(deals));
    if (storeBaseline.confirmedNow.length) {
      const awaitingRetry = new Set(oldPending.map(item => item.hash));
      const existing = orderedHashes.filter(hash => storeBaseline.confirmedNow.includes(String(dealsByHash.get(hash)?.store)) && !awaitingRetry.has(hash));
      await seedSeenDiscounts(String(guild._id), existing);
      await GuildModel.updateOne({ _id: guild._id }, { $set: { discountsBaselinedStores: storeBaseline.next } });
      logger("INFO", CRON_CONTEXT, `Linia de start pentru ${storeBaseline.confirmedNow.join(", ")} salvata la primul raspuns complet pentru guild ${guild._id}; ofertele deja existente nu se trimit`);
    }
    const candidateHashes = Array.from(new Set([...oldPending.map(item => item.hash), ...orderedHashes]));
    const seenSet = new Set(await loadSeenDiscountHashes(String(guild._id), candidateHashes));
    const pending = planPendingDiscounts({
      oldPending,
      orderedHashes,
      dealsByHash,
      seenSet,
      now: new Date(),
      maxAttempts: PENDING_DISCOUNT_MAX_ATTEMPTS,
      graceCycles: PENDING_DISCOUNT_GRACE_CYCLES,
      limit: PENDING_DISCOUNTS_LIMIT,
      passesFilters: deal => dealPassesFilters(deal, guild),
      decodeSnapshot: decodePendingDiscountSnapshot
    });

    const persistPending = (items: PendingDiscount[], dead: DeadLetterEntry[]) => persistGuildCycleState(
      GuildModel, GuildDeadLetterModel, String(guild._id),
      { ...subscriptionFilterFor({ kind: NOTIFICATION_KIND, guildId: String(guild._id), channelId: channel.id }), seenHashVersionDiscounts: HASH_VERSION },
      { pendingDiscounts: items.slice(-PENDING_DISCOUNTS_LIMIT) }, dead
    );
    if (deliversByDigest(guild)) return persistPending(pending, []);

    const claimRetries: PendingDiscount[] = [];
    const sendRetries: PendingDiscount[] = [];
    const deadLettered: DeadLetterEntry[] = [];
    const currency = guild.currency || DEFAULT_CURRENCY;
    const notificationMode: NotificationMode = guild.notificationMode === "compact" ? "compact" : "detailed";

    function retryOrDeadLetter(item: PendingDiscount, err: unknown, retries: PendingDiscount[]): void {
      const failure = planDiscountFailure(item, PENDING_DISCOUNT_MAX_ATTEMPTS);
      if (failure.action === "requeue") retries.push(failure.retry);
      else deadLettered.push(buildDeadLetterEntry({
        kind: NOTIFICATION_KIND, itemId: item.hash, title: item.snapshot?.title,
        reason: transientErrorMessage(err), attempts: failure.attempts
      }));
    }

    await runGuildNotificationCycle<PendingDiscount>(cycleEnvironment, {
      kind: NOTIFICATION_KIND,
      guildId: String(guild._id),
      channel,
      limit: MAX_DEALS_PER_CYCLE,
      candidates: pending.filter(item => Boolean(item)),
      identify: item => ({
        itemId: item.hash,
        describe: `reducerea ${item.hash}`
      }),
      claim: item => claimSeenDiscount(String(guild._id), channel.id, item.hash),
      buildEmbed: async item => {
        const snapshot = item.snapshot;
        if (!snapshot) throw new Error(`PendingDiscount ${item.hash} fara snapshot valid`);
        const enriched = await enrichDealData(snapshot, currency);
        const priced = await withLowestSeenPrice(readDealPriceHistory, enriched, currency).catch((error: unknown) => {
          logger("WARN", "DEAL_PRICE_HISTORY", "Istoricul pretului nu a putut fi citit", transientErrorMessage(error));
          return enriched;
        });
        return buildDealEmbed(priced, notificationMode, currency);
      },
      buildComponents: items => dealActionRows(items.flatMap(item => item.snapshot ?? []), currency),
      releaseClaim: item => rollbackSeenDiscount(String(guild._id), item.hash),
      disableChannel: reason => disableDiscountsForChannelError(String(guild._id), channel.id, reason),
      onClaimFailure: (item, err) => { retryOrDeadLetter(item, err, claimRetries); },
      onSendFailure: (failed, err) => {
        for (const item of failed) retryOrDeadLetter(item, err, sendRetries);
      },
      transientPolicy: "stop",
      messageTemplate: guild.discountMessageTemplate,
      roleId: guild.discountRoleId,
      persist: outcome => persistPending([...claimRetries, ...outcome.unclaimed, ...sendRetries], deadLettered)
    });
  }

  function alertsOf(guild: GuildSettings): readonly PriceAlertRule[] {
    return Array.isArray(guild.priceAlerts) ? guild.priceAlerts : [];
  }

  function groupAlertAppIds(guilds: readonly GuildSettings[]): Map<string, Set<string>> {
    const grouped = new Map<string, Set<string>>();
    for (const alert of guilds.flatMap(alertsOf)) {
      const appId = String(alert.appId || "").trim();
      if (!appId) continue;
      const currency = normalizeCurrencyKey(alert.currency);
      const appIds = grouped.get(currency) ?? new Set<string>();
      appIds.add(appId);
      grouped.set(currency, appIds);
    }
    return grouped;
  }

  async function checkForDiscounts(client: NotificationDiscordClient, shouldAbort: (() => boolean) | null = null): Promise<void> {
    if (shouldAbort?.()) return;
    const guilds = await GuildModel.find({
      discountsSubscribed: true,
      discountChannelId: { $ne: null },
      discountsInitializing: { $ne: true }
    }).lean();
    if (!guilds.length) return;

    const dealsPromises = new Map<string, Promise<DealInfo[]>>();
    async function dealsForCurrency(currency: unknown): Promise<DealInfo[]> {
      const cur = normalizeCurrencyKey(currency);
      const cached = getDealsCacheData(cur);
      if (cached) return cached;
      const pending = dealsPromises.get(cur);
      if (pending) return pending;
      const loading = loadNotificationFeed({
          snapshotId: `deals:${cur}`,
          fetchFresh: () => fetchDeals({ currency: cur, fromCron: true }),
          decodeItem: decodePendingDiscountSnapshot,
          persistFresh: async deals => {
            setDealsCache(cur, deals);
            if (persistFetchSnapshot) await persistFetchSnapshot(`deals:${cur}`, deals).catch(() => undefined);
          },
          loadSnapshot: loadFetchSnapshot,
          maxSnapshotAgeMs: SNAPSHOT_FALLBACK_MAX_AGE_MS,
          invalidSnapshotItemPolicy: "reject-snapshot",
          onFallback: error => logger("WARN", CRON_CONTEXT, `Fetch reduceri esuat pentru ${cur}; folosesc snapshot-ul recent din event store`, transientErrorMessage(error))
        });
      dealsPromises.set(cur, loading);
      return loading;
    }

    const appIdsByCurrency = groupAlertAppIds(guilds);
    const steamPricesPromises = new Map<string, Promise<DealInfo[]>>();
    function steamPricesForCurrency(cur: string): Promise<DealInfo[]> {
      const pending = steamPricesPromises.get(cur);
      if (pending) return pending;
      const appIds = [...(appIdsByCurrency.get(cur) ?? [])];
      const loading = appIds.length ? fetchSteamAppPrices(appIds, cur) : Promise.resolve([]);
      steamPricesPromises.set(cur, loading);
      return loading;
    }

    async function processPriceAlerts(alertClient: NotificationDiscordClient, guild: GuildSettings): Promise<void> {
      const currencies = new Set(alertsOf(guild).map(alert => normalizeCurrencyKey(alert.currency)));
      if (!currencies.size) return;
      const dealsByCurrency = new Map<string, DealInfo[]>();
      const incomplete = new Set<string>();
      const missingStores = new Map<string, ReadonlySet<string>>();
      for (const cur of currencies) {
        const [feed, steam] = await Promise.all([
          settle(() => dealsForCurrency(cur)),
          settle(() => steamPricesForCurrency(cur))
        ]);
        for (const outcome of [feed, steam]) {
          if (outcome.ok) continue;
          incomplete.add(cur);
          logger("WARN", "PRICE_ALERT", `Nu am putut citi toate preturile ${cur} pentru guild ${guild._id}`, transientErrorMessage(outcome.error));
        }
        if (feed.ok) missingStores.set(cur, new Set(missingDiscountStores(feed.value)));
        dealsByCurrency.set(cur, [...(feed.ok ? feed.value : []), ...(steam.ok ? steam.value : [])]);
      }
      await processGuildPriceAlerts(alertClient, guild, dealsByCurrency, incomplete, missingStores);
    }

    const dispatch = await runConcurrent(guilds, GUILD_PROCESS_CONCURRENCY, guild => inLanguage(guild.language, async () => {
      if (shouldAbort?.()) return;
      const currency = normalizeCurrencyKey((guild as { currency?: string }).currency || DEFAULT_CURRENCY);
      const discounts = await settle(async () => processGuildDiscounts(client, guild, await dealsForCurrency(currency)));
      const alerts = await settle(() => processPriceAlerts(client, guild));
      if (!discounts.ok && !alerts.ok) logger("WARN", "PRICE_ALERT", `Alertele de pret au esuat si ele pentru guild ${guild._id}`, transientErrorMessage(alerts.error));
      if (!discounts.ok) throw discounts.error;
      if (!alerts.ok) throw alerts.error;
    }), {
      errorLogger: (guild, err) =>
        logger("WARN", CRON_CONTEXT, `Eroare procesare guild ${guild._id}`, transientErrorMessage(err))
    });
    if (dispatch.processed === 0 && dispatch.errors.length > 0) {
      throw new Error(`Reducerile au esuat pentru toate cele ${dispatch.errors.length} guild-uri abonate (fetch sau procesare): ${transientErrorMessage(dispatch.errors[0]?.error)}`);
    }
  }

  return { processGuildDiscounts, checkForDiscounts };
}
