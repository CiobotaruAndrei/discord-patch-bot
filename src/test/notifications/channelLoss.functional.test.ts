import type { TextPerLanguage } from "../../shared/language/botLanguage.js";
import test from "node:test";
import assert from "node:assert/strict";
import { DAILY_DIGEST_CHANNEL_LOSS } from "../../features/daily-digest/dailyDigestChannelLoss.js";
import { FUTURE_RELEASE_CHANNEL_LOSS } from "../../features/future-release/futureReleaseChannelLoss.js";
import { SUBSCRIPTION_CHANNEL_LOSS } from "../../features/subscriptions/subscriptionChannelLoss.js";
import { PLAYER_COUNT_CHANNEL_LOSS } from "../../features/player-count/playerCountRecoverySpecs.js";
import { stopModuleAfterChannelLoss } from "../../features/notification-delivery/channelLoss.js";
import { createFutureReleaseNotificationService } from "../../features/future-release/futureReleaseNotificationService.js";
import { createPlayerCountNotifier } from "../../features/player-count/playerCountNotifier.js";
import { valueAt } from "../recordedValuePath.js";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";

function recorder(matchedCount = 1) {
  const writes: Array<{ filter: unknown; update: unknown }> = [];
  const alerts: Array<{ kind: string; body: string; guildId?: string | undefined }> = [];
  return {
    writes,
    alerts,
    updateOne: async (filter: unknown, update: unknown) => { writes.push({ filter, update }); return { matchedCount, modifiedCount: matchedCount }; },
    adminAlert: async (kind: string, _title: TextPerLanguage, body: unknown, guildId?: string) => { alerts.push({ kind, body: typeof body === "function" ? requiredText(body()) : requiredText(body), guildId }); }
  };
}

const ALL_SPECS = {
  ...SUBSCRIPTION_CHANNEL_LOSS,
  futureRelease: FUTURE_RELEASE_CHANNEL_LOSS,
  playerCount: PLAYER_COUNT_CHANNEL_LOSS,
  digest: DAILY_DIGEST_CHANNEL_LOSS
};

const LOST_MODULE_FIELDS: Record<keyof typeof ALL_SPECS, { subscribed: string; channel: string; lastError: string; initializing?: string }> = {
  updates: { subscribed: "subscribed", channel: "notificationChannelId", lastError: "updatesLastError", initializing: "updatesInitializing" },
  discounts: { subscribed: "discountsSubscribed", channel: "discountChannelId", lastError: "discountsLastError", initializing: "discountsInitializing" },
  dlc: { subscribed: "dlcSubscribed", channel: "dlcChannelId", lastError: "dlcLastError", initializing: "dlcInitializing" },
  futureRelease: { subscribed: "futureReleaseSubscribed", channel: "futureReleaseChannelId", lastError: "futureReleaseLastError", initializing: "futureReleaseInitializing" },
  playerCount: { subscribed: "playerCountSubscribed", channel: "playerCountChannelId", lastError: "playerCountLastError", initializing: "playerCountInitializing" },
  digest: { subscribed: "digestEnabled", channel: "digestChannelId", lastError: "digestLastError" }
};

test("fiecare modul oprit automat pastreaza motivul si anunta adminii", async () => {
  for (const [name, fields] of Object.entries(LOST_MODULE_FIELDS)) {
    const spec = Object.entries(ALL_SPECS).find(([key]) => key === name)?.[1];
    assert.ok(spec, name);
    const store = recorder();
    await stopModuleAfterChannelLoss({ GuildModel: store, adminAlert: store.adminAlert }, spec, "g1", "ch1", "Missing Access");
    assert.deepEqual(itemAt(store.writes, 0).filter, { _id: "g1", [fields.channel]: "ch1" });
    assert.equal(valueAt(itemAt(store.writes, 0).update, "$set", fields.subscribed), false);
    assert.equal(valueAt(itemAt(store.writes, 0).update, "$set", fields.channel), null);
    if (fields.initializing) assert.equal(valueAt(itemAt(store.writes, 0).update, "$set", fields.initializing), false);
    assert.equal(valueAt(itemAt(store.writes, 0).update, "$set", fields.lastError, "message"), "Missing Access");
    assert.deepEqual(store.alerts.map(alert => [alert.kind, alert.guildId]), [[spec.alertKind, "g1"]]);
  }
});

test("un modul mutat intre timp pe alt canal nu produce alerta de oprire", async () => {
  const store = recorder(0);
  await stopModuleAfterChannelLoss({ GuildModel: store, adminAlert: store.adminAlert }, PLAYER_COUNT_CHANNEL_LOSS, "g1", "vechi", "Unknown Channel");
  assert.equal(store.alerts.length, 0);
});

test("player-count: un canal sters opreste alertele cu motiv si alerta pentru admini", async () => {
  const store = recorder();
  const notifier = createPlayerCountNotifier({
    GuildModel: {
      find: () => ({ lean: async () => [{ _id: "g1", playerCountChannelId: "sters", playerCountSubscribed: true }] }),
      updateOne: store.updateOne
    },
    logger: () => undefined,
    concurrency: 1,
    adminAlert: store.adminAlert,
    listWatched: async () => new Map(),
    claimChange: async () => null,
    releaseChange: async () => true
  });
  const client = { channels: { fetch: async () => { throw Object.assign(new Error("Unknown Channel"), { code: 10003 }); } } };
  const missed = await notifier.notifyMilestone(client, { key: "cs2", name: "CS2", appId: "730" }, 100, 200, new Date());
  assert.deepEqual(missed, [], "un canal sters nu se reincearca");
  assert.equal(valueAt(itemAt(store.writes, 0).update, "$set", "playerCountLastError", "message"), "Unknown Channel");
  assert.equal(itemAt(store.alerts, 0).kind, "discord:player-count-channel-disabled");
});

test("future-release: un canal inaccesibil opreste notificarile cu motiv si alerta pentru admini", async () => {
  const store = recorder();
  const service = createFutureReleaseNotificationService({
    withMongoRetry: fn => fn(),
    GuildModel: { exists: async () => ({ _id: "g1" }), updateOne: store.updateOne },
    listSubscribedGuilds: async () => [{
      _id: "g1",
      futureReleaseChannelId: "ch1",
      futureReleaseActivationId: "act",
      futureReleaseGames: [{ gameName: "silksong", addedBy: "admin", addedAt: new Date(), baselineDone: true }]
    }],
    logger: () => undefined,
    adminAlert: store.adminAlert,
    resolveOutboundChannel: async ({ disableFn }) => {
      await disableFn("g1", "ch1", "Missing Access");
      return { abort: true, channel: null };
    },
    findSteamGame: async () => null,
    fetchSteamPriceDetails: async () => null,
    DEFAULT_CURRENCY: "EUR"
  });
  await service.checkForFutureReleases({ user: { id: "bot" }, channels: { fetch: async () => null } }, []);
  assert.deepEqual(itemAt(store.writes, 0).filter, { _id: "g1", futureReleaseChannelId: "ch1" });
  assert.equal(valueAt(itemAt(store.writes, 0).update, "$unset", "futureReleaseActivationId"), "");
  assert.equal(valueAt(itemAt(store.writes, 0).update, "$set", "futureReleaseLastError", "message"), "Missing Access");
  assert.equal(itemAt(store.alerts, 0).kind, "discord:future-release-channel-disabled");
});
