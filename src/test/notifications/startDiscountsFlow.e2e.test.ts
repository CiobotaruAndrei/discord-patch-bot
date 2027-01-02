import { createPlayerCountWatchCollection } from "../playerCountWatchTestKit.js";
import { makeStore } from "../deliverableOutboxStore.js";
import { personalPriceAlertStore } from "../personalPriceAlertStore.js";
import { decodePendingDiscountSnapshot, decodeUpdateFetchSnapshot } from "../../sources/fetchSnapshotDecoding.js";
import test from "node:test";
import type { DealInfo } from "../../sources/sourceTypes.js";
import { createGuildModel, createSeenCollection, type StoredGuild } from "../inMemoryGuildStoreTestKit.js";
import { unusedNotificationPorts } from "../notificationRuntimeTestKit.js";
import { testRuntimeEnv } from "../runtimeEnvTestKit.js";
import { createDeadLetterCollection } from "../notificationServiceTestKit.js";
import { runConcurrent } from "../../shared/concurrentWork.js";
import assert from "node:assert/strict";
import { dealPassesFilters, mapToObject, rotateAfter, toEntries } from "../../domain/deals/filtersCore.js";
import { normalizePendingDiscountArray, normalizePendingUpdateArray } from "../../features/notification-cycle/pendingQueueNormalization.js";

process.env.MONGO_URI ||= "mongodb://localhost:27017/discord-patch-bot-test";
process.env.DISCORD_TOKEN ||= "test_discord_token";
process.env.DISCORD_CLIENT_ID ||= "test_discord_client_id";
process.env.METRICS_PUBLIC ||= "true";

type DealDoc = DealInfo;
type SentPayload = { embeds?: Array<Record<string, unknown>>; content?: string };
type FlowDeps = NotificationsRuntimeDeps & Omit<Parameters<typeof attachInteractions.createSubscriptionInteractionHandlers>[0], keyof ReturnType<typeof attachNotifications.createNotificationRuntime>>;

import attachInteractions from "../../features/subscriptions/commands/subscriptionNotificationHandlers.js";
import attachNotifications from "../../features/notifications/index.js";
import type { NotificationsRuntimeDeps } from "../../features/notifications/notificationRuntimeContracts.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

const oldDeal: DealDoc = {
  id: "old-deal",
  title: "Old discount",
  salePrice: "9.99",
  normalPrice: "19.99",
  savings: "50",
  store: "Steam"
};

const newDeal: DealDoc = {
  id: "new-deal",
  title: "New discount",
  salePrice: "4.99",
  normalPrice: "29.99",
  savings: "83",
  store: "Steam"
};

function makeStartDiscountsInteraction(channel: { id: string }) {
  return {
    guild: { id: "guild-1" },
    channel,
    client: { user: { id: "bot-id" } },
    deferred: false,
    replied: false,
    options: {
      getSubcommand: () => "reduceri"
    }
  };
}

const epicDeal: DealDoc = { ...oldDeal, id: "epic-old", title: "Epic old discount", store: "Epic Games" };
const gogDeal: DealDoc = { ...oldDeal, id: "gog-old", title: "GOG old discount", store: "GOG" };

function buildContext(guild: StoredGuild, channel: { id: string; send: (payload: SentPayload) => Promise<unknown> }, feeds: DealDoc[][] = [[oldDeal, epicDeal, gogDeal], [oldDeal, epicDeal, gogDeal, newDeal]]) {
  let fetchDealsCallCount = 0;
  const outbox = makeStore();
  const replies: unknown[] = [];
  const dealsCacheWrites: Array<{ currency: string; deals: DealDoc[] }> = [];
  const GuildSeenDiscountModel = createSeenCollection(["guildId", "dealHash"]);
  const context: FlowDeps = {
    adminAlert: async () => undefined,
    loadFetchSnapshot: async () => null,
    saveFetchSnapshot: async () => undefined,
    ...unusedNotificationPorts(),
    NotificationOutboxModel: outbox.model,
    NotificationOutboxSentModel: outbox.sentModel,
    PersonalPriceAlertModel: personalPriceAlertStore(),
    GuildModel: createGuildModel(guild),
    PlayerCountWatchModel: createPlayerCountWatchCollection(),
    GuildSeenDiscountModel,
    GuildSeenUpdateModel: createSeenCollection(["guildId", "gameKey", "updateId"]),
    GuildSeenDlcModel: createSeenCollection(["guildId", "dlcKey"]),
    GuildDeadLetterModel: createDeadLetterCollection(),
    decodeUpdateFetchSnapshot,
    listMissingChannelPerms: () => null,
    fetchSteamCurrentPlayers: async () => ({ playerCount: 0, success: false }),
    logger: (_level: string, _context: string, _message: string, _meta?: unknown) => undefined,
    DEFAULT_CURRENCY: "USD",
    runConcurrent,
    decodePendingDiscountSnapshot,
    getLatestForAllGames: async () => [],
    fetchSteamAppPrices: async () => [],
    fetchDeals: async () => {
      fetchDealsCallCount += 1;
      return itemAt(feeds, Math.min(fetchDealsCallCount, feeds.length) - 1);
    },
    enrichDealData: async (deal: DealDoc) => ({ ...deal, enriched: true }),
    readDealPriceHistory: async () => [],
    dealHash: (deal: DealDoc) => requiredText(deal.id),
    canSendEmbeds: () => true,
    missingChannelPermsMessage: () => "Missing channel permissions",
    buildUpdateEmbed: () => ({}),
    buildDealEmbed: (deal: DealDoc, mode: string, currency: string) => ({
      currency,
      dealId: deal.id,
      enriched: deal.enriched === true,
      mode,
      title: deal.title
    }),
    setUpdatesCache: () => undefined,
    getDealsCacheData: () => null,
    setDealsCache: (currency: string, deals: DealDoc[]) => { dealsCacheWrites.push({ currency, deals }); },
    normalizeCurrencyKey: (currency: unknown) => requiredText(currency || "USD"),
    normalizePendingUpdateArray,
    normalizePendingDiscountArray,
    toEntries,
    rotateAfter,
    mapToObject,
    dealPassesFilters,
    withMongoRetry: async <T>(fn: () => Promise<T>) => fn(),
    OP_UPDATE_OPTS: {},
    SEEN_PER_GAME_LIMIT: 50,
    PENDING_UPDATE_MAX_AGE_MS: 24 * 60 * 60 * 1000,
    PENDING_UPDATE_MAX_ATTEMPTS: 3,
    PENDING_UPDATES_PER_GAME_LIMIT: 10,
    MAX_UPDATES_PER_CYCLE: 5,
    GUILD_PROCESS_CONCURRENCY: 2,
    DEALS_HISTORY_LIMIT: 50,
    PENDING_DISCOUNT_MAX_ATTEMPTS: 3,
    PENDING_DISCOUNT_GRACE_CYCLES: 1,
    PENDING_DISCOUNTS_LIMIT: 10,
    MAX_DEALS_PER_CYCLE: 5,
    env: testRuntimeEnv({
      NOTIFICATION_OUTBOX_DRAIN_LIMIT: 50,
      NOTIFICATION_OUTBOX_CHANNEL_CONCURRENCY: 4,
      NOTIFICATION_OUTBOX_MAX_AGE_MS: 6 * 24 * 3600_000,
      NOTIFICATION_OUTBOX_RECOVERY_VERIFY: false,
      NOTIFICATION_OUTBOX_RECOVERY_STRICT: false,
      NOTIFICATION_OUTBOX_RECOVERY_HISTORY_LIMIT: 25,
      DISCORD_SEND_RATE_CAPACITY: 5,
      DISCORD_SEND_RATE_PER_SEC: 5,
      DISCORD_SEND_RATE_MAX_WAIT_MS: 5000
    }),
    getGuildSettings: async () => ({ _id: "guild-1", currency: "USD", enabledGames: [] }),
    makeActivationId: () => "discount-activation-1",
    formatUserError: (_err: unknown, fallback: string) => fallback,
    safeDefer: async (interaction: { deferred?: boolean }) => { interaction.deferred = true; },
    safeEdit: async (_interaction: unknown, payload: unknown) => {
      replies.push(payload);
      return payload;
    }
  };

  const notifications = attachNotifications.createNotificationRuntime(context);
  const interactions = attachInteractions.createSubscriptionInteractionHandlers({ ...context, ...notifications });

  const client = {
    isReady: () => true,
    user: { id: "bot-id" },
    channels: {
      fetch: async (channelId: string) => channelId === channel.id ? channel : null
    }
  };

  return { context: { ...notifications, ...interactions }, client, replies, dealsCacheWrites, seenDiscountStore: GuildSeenDiscountModel };
}

test("/start reduceri baseline plus cron sends only the next unseen deal", async () => {
  const guild: StoredGuild = {
    _id: "guild-1",
    discountsSubscribed: false,
    discountChannelId: null,
    discountsInitializing: false,
    pendingDiscounts: [],
    seenDiscounts: []
  };
  const sentPayloads: SentPayload[] = [];
  const channel = {
    id: "channel-discounts",
    send: async (payload: SentPayload) => {
      sentPayloads.push(payload);
      return { id: `message-${sentPayloads.length}` };
    }
  };
  const { context, client, replies, dealsCacheWrites, seenDiscountStore } = buildContext(guild, channel);

  await context.handleStartInteraction(makeStartDiscountsInteraction(channel), []);
  await context.checkForDiscounts(client);
  await context.drainOutbox(client);

  assert.deepEqual(replies, ["OK: Alerte reduceri activate pe acest canal. Valuta: **USD**."]);
  assert.equal(sentPayloads.length, 1);
  assert.equal(itemAt(sentPayloads, 0).embeds?.[0]?.title, "New discount");
  assert.equal(itemAt(sentPayloads, 0).embeds?.[0]?.dealId, "new-deal");
  assert.equal(itemAt(sentPayloads, 0).embeds?.[0]?.enriched, true);
  assert.ok(seenDiscountStore.keys().has("guild-1|old-deal"), "baseline-ul de la /start e seed-uit in colectia dedicata");
  assert.ok(seenDiscountStore.keys().has("guild-1|new-deal"), "deal-ul nou trimis de cron ramane marcat in colectia dedicata");
  assert.deepEqual(guild.pendingDiscounts, []);
  assert.equal(dealsCacheWrites.length, 2, "start reduceri should cache the baseline, then cron should refresh the deals cache");
  assert.deepEqual(
    dealsCacheWrites.map(write => write.deals.map(deal => deal.id)),
    [["old-deal", "epic-old", "gog-old"], ["old-deal", "epic-old", "gog-old", "new-deal"]]
  );
});

test("/start reduceri cu Epic cazut: ofertele Epic existente la revenire nu se anunta, cele noi da", async () => {
  const guild: StoredGuild = { _id: "guild-1", discountsSubscribed: false, discountChannelId: null, discountsInitializing: false, pendingDiscounts: [], seenDiscounts: [] };
  const sent: string[] = [];
  const channel = {
    id: "channel-discounts",
    send: async (payload: SentPayload) => { sent.push(...(payload.embeds ?? []).map(embed => requiredText(embed.dealId))); return { id: "m" }; }
  };
  const freeGame: DealDoc = { ...epicDeal, id: "epic-free", salePrice: "0.00", partialStoreFeed: true };
  const epicNew: DealDoc = { ...epicDeal, id: "epic-new" };
  const { context, client, replies } = buildContext(guild, channel, [[oldDeal], [oldDeal, freeGame], [oldDeal, epicDeal], [oldDeal, epicDeal, epicNew]]);

  await context.handleStartInteraction(makeStartDiscountsInteraction(channel), []);
  assert.match(requiredText(replies[0]), /Nu a raspuns complet: Epic Games, GOG/);
  assert.deepEqual(guild.discountsBaselinedStores, ["Steam"]);

  await context.checkForDiscounts(client);
  await context.drainOutbox(client);
  assert.deepEqual(sent, ["epic-free"], "lista de rezerva a jocurilor gratuite se anunta, dar nu tine loc de raspuns complet");
  assert.deepEqual(guild.discountsBaselinedStores, ["Steam"]);

  await context.checkForDiscounts(client);
  await context.drainOutbox(client);
  assert.deepEqual(sent, ["epic-free"], "prima lista completa Epic este doar linia de start");
  assert.deepEqual(guild.discountsBaselinedStores, ["Steam", "Epic Games"]);

  await context.checkForDiscounts(client);
  await context.drainOutbox(client);
  assert.deepEqual(sent, ["epic-free", "epic-new"]);
});

test("un server abonat inainte de GOG nu primeste ofertele GOG deja existente, doar pe cele noi", async () => {
  const guild: StoredGuild = { _id: "guild-1", discountsSubscribed: false, discountChannelId: null, discountsInitializing: false, pendingDiscounts: [], seenDiscounts: [] };
  const sent: string[] = [];
  const channel = {
    id: "channel-discounts",
    send: async (payload: SentPayload) => { sent.push(...(payload.embeds ?? []).map(embed => requiredText(embed.dealId))); return { id: "m" }; }
  };
  const gogOld: DealDoc = { ...epicDeal, id: "gog-old", store: "GOG" };
  const gogNew: DealDoc = { ...gogOld, id: "gog-new" };
  const { context, client } = buildContext(guild, channel, [[oldDeal, epicDeal], [oldDeal, epicDeal, gogOld], [oldDeal, epicDeal, gogOld, gogNew]]);
  await context.handleStartInteraction(makeStartDiscountsInteraction(channel), []);
  delete guild.discountsBaselinedStores;

  await context.checkForDiscounts(client);
  await context.drainOutbox(client);
  assert.deepEqual(sent, [], "prima lista GOG este doar linia de start");
  assert.deepEqual(guild.discountsBaselinedStores, ["Steam", "Epic Games", "GOG"]);

  await context.checkForDiscounts(client);
  await context.drainOutbox(client);
  assert.deepEqual(sent, ["gog-new"]);
});
