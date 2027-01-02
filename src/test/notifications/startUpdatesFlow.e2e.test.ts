import { createPlayerCountWatchCollection } from "../playerCountWatchTestKit.js";
import { makeStore } from "../deliverableOutboxStore.js";
import { personalPriceAlertStore } from "../personalPriceAlertStore.js";
import { decodePendingDiscountSnapshot, decodeUpdateFetchSnapshot } from "../../sources/fetchSnapshotDecoding.js";
import test from "node:test";
import { unusedNotificationPorts } from "../notificationRuntimeTestKit.js";
import { testRuntimeEnv } from "../runtimeEnvTestKit.js";
import { createDeadLetterCollection, normalizedUpdate } from "../notificationServiceTestKit.js";
import { runConcurrent } from "../../shared/concurrentWork.js";
import type { DealInfo, EmbeddableUpdate } from "../../sources/sourceTypes.js";
import { createGuildModel, createSeenCollection, type StoredGuild } from "../inMemoryGuildStoreTestKit.js";
import assert from "node:assert/strict";
import { dealPassesFilters, mapToObject, rotateAfter, toEntries } from "../../domain/deals/filtersCore.js";
import { normalizePendingDiscountArray, normalizePendingUpdateArray } from "../../features/notification-cycle/pendingQueueNormalization.js";

process.env.MONGO_URI ||= "mongodb://localhost:27017/discord-patch-bot-test";
process.env.DISCORD_TOKEN ||= "test_discord_token";
process.env.DISCORD_CLIENT_ID ||= "test_discord_client_id";
process.env.METRICS_PUBLIC ||= "true";

type Game = { key: string; name: string };
type SentPayload = { embeds?: Array<Record<string, unknown>>; content?: string };
type FlowDeps = NotificationsRuntimeDeps & Omit<Parameters<typeof attachInteractions.createSubscriptionInteractionHandlers>[0], keyof ReturnType<typeof attachNotifications.createNotificationRuntime>>;

import attachInteractions from "../../features/subscriptions/commands/subscriptionNotificationHandlers.js";
import attachNotifications from "../../features/notifications/index.js";
import type { NotificationsRuntimeDeps } from "../../features/notifications/notificationRuntimeContracts.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

const games: Game[] = [
  { key: "cs2", name: "Counter-Strike 2" },
  { key: "fortnite", name: "Fortnite" }
];

const oldUpdate = normalizedUpdate({
  id: "old-update",
  title: "Old patch",
  link: "https://example.test/old",
  excerpt: "Initial baseline",
  timestamp: "2026-05-20T10:00:00.000Z"
});

const newUpdate = normalizedUpdate({
  id: "new-update",
  title: "New patch",
  link: "https://example.test/new",
  excerpt: "Fresh cron update",
  timestamp: "2026-05-21T10:00:00.000Z"
});

function makeStartUpdatesInteraction(channel: { id: string }) {
  return {
    guild: { id: "guild-1" },
    channel,
    client: { user: { id: "bot-id" } },
    deferred: false,
    replied: false,
    options: {
      getSubcommand: () => "updates"
    }
  };
}

function buildContext(guild: StoredGuild, channel: { id: string; send: (payload: SentPayload) => Promise<unknown> }) {
  let latestCallCount = 0;
  const outbox = makeStore();
  const replies: unknown[] = [];
  const updatesCache: unknown[] = [];
  const GuildSeenUpdateModel = createSeenCollection(["guildId", "gameKey", "updateId"]);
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
    GuildSeenUpdateModel,
    GuildSeenDiscountModel: createSeenCollection(["guildId", "dealHash"]),
    GuildSeenDlcModel: createSeenCollection(["guildId", "dlcKey"]),
    GuildDeadLetterModel: createDeadLetterCollection(),
    decodeUpdateFetchSnapshot,
    logger: (_level: string, _context: string, _message: string, _meta?: unknown) => undefined,
    DEFAULT_CURRENCY: "USD",
    runConcurrent,
    decodePendingDiscountSnapshot,
    getLatestForAllGames: async () => {
      latestCallCount += 1;
      return [{ game: itemAt(games, 0), latest: latestCallCount === 1 ? oldUpdate : newUpdate, error: null }];
    },
    fetchSteamAppPrices: async () => [],
    fetchDeals: async () => [],
    enrichDealData: async (deal: DealInfo) => deal,
    readDealPriceHistory: async () => [],
    dealHash: (deal: unknown) => JSON.stringify(deal),
    canSendEmbeds: () => true,
    listMissingChannelPerms: () => null,
    fetchSteamCurrentPlayers: async () => ({ playerCount: 0, success: false }),
    missingChannelPermsMessage: () => "Missing channel permissions",
    buildUpdateEmbed: (gameName: string, update: EmbeddableUpdate, mode: string) => ({
      gameName,
      mode,
      title: update.title,
      link: update.link
    }),
    buildDealEmbed: (deal: unknown) => ({ deal }),
    setUpdatesCache: (data: unknown) => { updatesCache.push(data); },
    getDealsCacheData: () => null,
    setDealsCache: () => undefined,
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
    getGuildSettings: async () => ({ _id: "guild-1", enabledGames: [] }),
    makeActivationId: () => "activation-1",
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

  return { context: { ...notifications, ...interactions }, client, replies, updatesCache, seenUpdateStore: GuildSeenUpdateModel };
}

test("/start updates baseline plus cron sends only the next unseen update", async () => {
  const guild: StoredGuild = {
    _id: "guild-1",
    subscribed: false,
    notificationChannelId: null,
    updatesInitializing: false,
    pendingUpdates: {},
    seen: {}
  };
  const sentPayloads: SentPayload[] = [];
  const channel = {
    id: "channel-updates",
    send: async (payload: SentPayload) => {
      sentPayloads.push(payload);
      return { id: `message-${sentPayloads.length}` };
    }
  };
  const { context, client, replies, updatesCache, seenUpdateStore } = buildContext(guild, channel);

  await context.handleStartInteraction(makeStartUpdatesInteraction(channel), games);
  await context.checkForUpdates(client, games);
  await context.drainOutbox(client);

  assert.deepEqual(replies, ["OK: Update-uri automate activate."]);
  assert.equal(sentPayloads.length, 1);
  assert.equal(itemAt(sentPayloads, 0).embeds?.[0]?.title, "New patch");
  assert.equal(itemAt(sentPayloads, 0).embeds?.[0]?.link, "https://example.test/new");
  assert.ok(seenUpdateStore.keys().has("guild-1|cs2|old-update"), "baseline-ul de la /start e seed-uit in colectia dedicata");
  assert.ok(seenUpdateStore.keys().has("guild-1|cs2|new-update"), "update-ul nou trimis de cron e claim-uit in colectia dedicata");
  assert.deepEqual(guild.pendingUpdates, {});
  assert.equal(guild.lastProcessedGameKey, "cs2");
  assert.equal(updatesCache.length, 1, "cron should refresh the updates cache once");
});

test("botul oprit in timpul pornirii: abonamentul se reia la cron, fara update-uri vechi", async () => {
  const guild: StoredGuild = {
    _id: "guild-1",
    subscribed: true,
    notificationChannelId: "channel-updates",
    updatesInitializing: true,
    updatesActivationId: "0123456789abcdef",
    pendingUpdates: {}
  };
  const sentPayloads: SentPayload[] = [];
  const channel = { id: "channel-updates", send: async (payload: SentPayload) => { sentPayloads.push(payload); return { id: "m1" }; } };
  const { context, client } = buildContext(guild, channel);

  await context.checkForUpdates(client, games);
  await context.drainOutbox(client);
  assert.equal(guild.updatesInitializing, false);
  assert.equal(sentPayloads.length, 0, "primul ciclu doar stabileste linia de start");

  await context.checkForUpdates(client, games);
  await context.drainOutbox(client);
  assert.deepEqual(sentPayloads.map(payload => payload.embeds?.[0]?.title), ["New patch"]);
});
