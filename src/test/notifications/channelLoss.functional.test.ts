import type { TextPerLanguage } from "../../shared/language/botLanguage.js";
import test from "node:test";
import assert from "node:assert/strict";
import { CHANNEL_LOSS_SPECS, stopModuleAfterChannelLoss } from "../../features/notifications/channelLoss.js";
import { createFutureReleaseNotificationService } from "../../features/notifications/futureReleaseNotificationService.js";
import { createPlayerCountNotifier } from "../../features/player-count/playerCountNotifier.js";
import { valueAt } from "../recordedValuePath.js";

function recorder(matchedCount = 1) {
  const writes: Array<{ filter: unknown; update: unknown }> = [];
  const alerts: Array<{ kind: string; body: string; guildId?: string }> = [];
  return {
    writes,
    alerts,
    updateOne: async (filter: unknown, update: unknown) => { writes.push({ filter, update }); return { matchedCount, modifiedCount: matchedCount }; },
    adminAlert: async (kind: string, _title: TextPerLanguage, body: unknown, guildId?: string) => { alerts.push({ kind, body: typeof body === "function" ? String(body()) : String(body), guildId }); }
  };
}

test("fiecare modul oprit automat pastreaza motivul si anunta adminii", async () => {
  for (const spec of Object.values(CHANNEL_LOSS_SPECS)) {
    const store = recorder();
    await stopModuleAfterChannelLoss({ GuildModel: store, adminAlert: store.adminAlert }, spec, "g1", "ch1", "Missing Access");
    assert.deepEqual(store.writes[0].filter, { _id: "g1", [spec.channelField]: "ch1" });
    assert.equal(valueAt(store.writes[0].update, "$set", spec.subscribedField), false);
    assert.equal(valueAt(store.writes[0].update, "$set", spec.lastErrorField, "message"), "Missing Access");
    assert.deepEqual(store.alerts.map(alert => [alert.kind, alert.guildId]), [[spec.alertKind, "g1"]]);
  }
});

test("un modul mutat intre timp pe alt canal nu produce alerta de oprire", async () => {
  const store = recorder(0);
  await stopModuleAfterChannelLoss({ GuildModel: store, adminAlert: store.adminAlert }, CHANNEL_LOSS_SPECS.playerCount, "g1", "vechi", "Unknown Channel");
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
  assert.equal(valueAt(store.writes[0].update, "$set", "playerCountLastError", "message"), "Unknown Channel");
  assert.equal(store.alerts[0].kind, "discord:player-count-channel-disabled");
});

test("future-release: un canal inaccesibil opreste notificarile cu motiv si alerta pentru admini", async () => {
  const store = recorder();
  const service = createFutureReleaseNotificationService({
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
    searchSteamGameByName: async () => [],
    chooseBestSteamMatch: () => null,
    fetchSteamPriceDetails: async () => null,
    DEFAULT_CURRENCY: "EUR"
  });
  await service.checkForFutureReleases({ user: { id: "bot" }, channels: { fetch: async () => null } });
  assert.deepEqual(store.writes[0].filter, { _id: "g1", futureReleaseChannelId: "ch1" });
  assert.equal(valueAt(store.writes[0].update, "$unset", "futureReleaseActivationId"), "");
  assert.equal(valueAt(store.writes[0].update, "$set", "futureReleaseLastError", "message"), "Missing Access");
  assert.equal(store.alerts[0].kind, "discord:future-release-channel-disabled");
});
