import test from "node:test";
import assert from "node:assert/strict";

import { createYouTubeDeliveryExecutor } from "../../features/youtube/youtubeDeliveryExecutor.js";
import { createYouTubeMetadataResolver } from "../../features/youtube/youtubeMetadataResolver.js";
import { createDlcNotificationService } from "../../features/notifications/dlcNotificationService.js";
import { createPlayerCountNotifier } from "../../features/player-count/playerCountNotifier.js";

test("youtubeDeliveryExecutor: livrarea partiala multi-destinatie raporteaza succeededDestinations > 0", async () => {
  const warnings: string[] = [];
  const executor = createYouTubeDeliveryExecutor({
    logger: (level, _ctx, msg) => { if (level === "WARN") warnings.push(msg); },
    resolveOutboundChannel: async ({ channelId }) => ({
      abort: false,
      channel: {
        id: String(channelId || ""),
        send: async () => {
          if (channelId === "dest-2") throw new Error("channel down");
        }
      }
    }),
    disableNotificationsForChannelError: async () => ({}),
    removeRouteForChannelError: async () => ({}),
    sleepIfPositive: async () => undefined,
    batchDelayMs: 0,
    now: () => new Date("2026-07-01T00:00:00Z")
  });

  const { states } = await executor.deliverPrepared(
    { channels: { fetch: async () => null } },
    {
      _id: "g1",
      youtubeNotificationChannelId: "dest-1",
      youtubeChannelRoutes: [{ channelId: "UC1", discordChannelIds: ["dest-1", "dest-2"] }]
    },
    [{
      channel: { channelId: "UC1", channelName: "Ch", channelUrl: "https://youtube.com/channel/UC1", subscribedAt: new Date() },
      video: { videoId: "vid-1", channelId: "UC1", channelName: "Ch", title: "New Video", link: "https://youtu.be/vid-1", publishedAt: "2026-07-01T00:00:00Z", thumbnail: "" },
      metadata: { isShort: false, isLive: false, isPremiere: false, durationSeconds: 120 }
    }],
    true,
    () => false
  );

  assert.equal(states.length, 1);
  assert.equal(states[0]?.successful, false);
  assert.equal(states[0]?.succeededDestinations, 1);
  assert.equal(states[0]?.totalDestinations, 2);
  assert.ok(warnings.some(msg => msg.includes("Livrare YouTube partiala")));
});

test("youtubeMetadataResolver: promisiunile respinse sunt eliminate din cache pentru incercari ulterioare", async () => {
  let calls = 0;
  const { createMetadataCache } = createYouTubeMetadataResolver({
    fetchYouTubeVideoMetadata: async () => {
      calls += 1;
      if (calls === 1) throw new Error("transient 503");
      return { isShort: false, isLive: false, isPremiere: false, durationSeconds: 120 };
    }
  });
  const resolve = createMetadataCache();
  const video = { videoId: "v-retry", channelId: "UC1", channelName: "Ch", title: "T", link: "https://youtu.be/v-retry", publishedAt: "2026-07-01T00:00:00Z", thumbnail: "" };
  await assert.rejects(() => resolve(video), /transient 503/);
  const recovered = await resolve(video);
  assert.equal(recovered.durationSeconds, 120);
  assert.equal(calls, 2);
});

test("dlcNotificationService: un server cu dlcBaselineSeeded=true notifica primul DLC chiar daca seen e gol", async () => {
  const sent: unknown[] = [];
  const service = createDlcNotificationService({
    GuildModel: {
      find: () => ({ lean: async () => [{ _id: "g-dlc", dlcChannelId: "c-dlc", dlcBaselineSeeded: true, enabledGames: ["g1"] }] }),
      updateOne: async () => ({ modifiedCount: 1 })
    },
    logger: () => undefined,
    runConcurrent: async (items, _c, worker) => {
      for (let i = 0; i < items.length; i++) await worker(items[i], i);
      return { processed: items.length, succeeded: items.length, failed: 0, errors: [] };
    },
    resolveOutboundChannel: async ({ channelId }) => ({
      abort: false,
      channel: { id: String(channelId || "c-dlc"), send: async payload => { sent.push(payload); } }
    }),
    disableDlcForChannelError: async () => ({}),
    claimSeenDlc: async () => ({ matchedCount: 1, upsertedCount: 1 }),
    rollbackSeenDlc: async () => ({}),
    loadSeenDlcs: async () => [],
    seedSeenDlcs: async () => undefined,
    isPermanentDiscordError: () => false,
    transientErrorMessage: err => String(err),
    fetchGameDlcs: async () => ({
      status: "ok",
      dlcs: [{ dlcKey: "dlc-999", name: "First Expansion", price: "9.99 EUR", link: "https://store.steampowered.com/app/999" }]
    }),
    fetchSteamPriceDetails: async () => null,
    dlcSource: {
      httpReq: async () => ({ data: "" }),
      safeCheerioLoad: () => { throw new Error("unused"); },
      logger: () => undefined
    },
    sleepIfPositive: async () => undefined,
    DEFAULT_CURRENCY: "USD",
    MAX_DLCS_PER_CYCLE: 10,
    DLC_FETCH_CONCURRENCY: 1,
    DISCORD_SEND_DELAY_MS: 0,
    GUILD_PROCESS_CONCURRENCY: 1
  });

  await service.checkForDlcs(
    { channels: { fetch: async () => null } },
    [{ key: "g1", name: "Game One", type: "steam", appId: "123" }]
  );
  assert.equal(sent.length, 1);
});

test("playerCountNotifier: dezactiveaza abonarea pe eroare Discord permanenta (10003) fara a consuma claimChange", async () => {
  let claimed = 0;
  const updateFilters: Array<Record<string, unknown>> = [];
  const notifier = createPlayerCountNotifier({
    GuildModel: {
      find: () => ({ lean: async () => [{ _id: "g-pc", playerCountChannelId: "dead-ch", playerCountSubscribed: true }] }),
      updateOne: async (filter, _update) => {
        updateFilters.push(filter);
        return { modifiedCount: 1 };
      }
    },
    logger: () => undefined,
    concurrency: 1,
    listWatched: async () => new Map(),
    claimChange: async () => {
      claimed += 1;
      return { significant: true, absoluteChange: 5000, percentChange: 50, direction: "up" };
    },
    releaseChange: async () => true
  });

  await notifier.notifyPlayerCountChanges(
    {
      channels: {
        fetch: async () => {
          throw Object.assign(new Error("Unknown Channel"), { code: 10003 });
        }
      }
    },
    { key: "cs2", name: "CS2", type: "steam", appId: "730" },
    15000,
    new Date()
  );

  assert.equal(claimed, 0);
  assert.deepEqual(updateFilters, [{ _id: "g-pc", playerCountChannelId: "dead-ch" }]);
});

test("o alerta player-count netrimisa din cauza unei erori temporare elibereaza schimbarea pentru ciclul urmator", async () => {
  const at = new Date("2026-12-23T10:00:00.000Z");
  const previous = { guildId: "g-pc", gameKey: "cs2", appId: "730", playerCount: 10000, fetchedAt: new Date(at.getTime() - 3_600_000) };
  const released: unknown[] = [];
  const disabled: unknown[] = [];
  const notifier = createPlayerCountNotifier({
    GuildModel: {
      find: () => ({ lean: async () => [{ _id: "g-pc", playerCountChannelId: "ch", playerCountSubscribed: true }] }),
      updateOne: async filter => { disabled.push(filter); return { modifiedCount: 1 }; }
    },
    logger: () => undefined,
    concurrency: 1,
    listWatched: async () => new Map([["g-pc", previous]]),
    claimChange: async () => ({ significant: true, absoluteChange: 5000, percentChange: 50, direction: "up" }),
    releaseChange: async (record, claimed) => { released.push([record, claimed]); return true; }
  });
  await notifier.notifyPlayerCountChanges(
    { channels: { fetch: async () => ({ id: "ch", send: async () => { throw new Error("Discord 503"); } }) } },
    { key: "cs2", name: "CS2", type: "steam", appId: "730" },
    15000,
    at
  );
  assert.deepEqual(released, [[previous, { playerCount: 15000, fetchedAt: at }]]);
  assert.deepEqual(disabled, []);
});
