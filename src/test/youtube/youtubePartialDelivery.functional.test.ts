import test from "node:test";
import assert from "node:assert/strict";
import { recordOf } from "../../shared/unknownValues.js";
import { createYouTubePendingDeliveries, type PendingDeliveryModelLike } from "../../features/youtube/youtubePendingDeliveries.js";
import { valueAt } from "../recordedValuePath.js";
import { channel, createYouTubeNotificationService, sequentialRunConcurrent, video } from "../youtubeServiceTestKit.js";

const metadata = { durationSeconds: 120, isShort: false, isLive: false, isPremiere: false };

function harness(routes: string[]) {
  const claimed = new Set<string>();
  const rows = new Map<string, string[]>();
  const sent: string[] = [];
  const failing = new Set<string>();
  const model: PendingDeliveryModelLike = {
    find: () => ({ lean: async () => [...rows].map(([videoId, pendingDestinationIds]) => ({ channelId: channel.channelId, videoId, pendingDestinationIds })) }),
    updateOne: async (filter, update) => {
      const videoId = String(filter.videoId);
      const saved = valueAt(update, "$set", "pendingDestinationIds");
      if (Array.isArray(saved)) {
        rows.set(videoId, saved.map(String));
        return { matchedCount: 1, modifiedCount: 1 };
      }
      const taken = JSON.stringify(rows.get(videoId)) === JSON.stringify(filter.pendingDestinationIds) && rows.delete(videoId);
      return { matchedCount: taken ? 1 : 0, modifiedCount: taken ? 1 : 0 };
    }
  };
  const guild = {
    _id: "g1",
    youtubeChannels: [channel],
    youtubeNotificationChannelId: "main",
    youtubeNotificationsEnabled: true,
    youtubeChannelRoutes: [{ channelId: channel.channelId, discordChannelIds: routes }]
  };
  const state = { metadataFails: false };
  const service = createYouTubeNotificationService({
    listActiveGuilds: async () => [guild],
    logger: () => undefined,
    runConcurrent: sequentialRunConcurrent,
    fetchYouTubeFeed: async () => [video],
    fetchYouTubeVideoMetadata: async () => {
      if (state.metadataFails) throw new Error("pagina indisponibila");
      return metadata;
    },
    videoPassesYouTubeFilters: () => true,
    claimVideo: async (_guildId, _channelId, videoId) => !claimed.has(videoId) && Boolean(claimed.add(videoId)),
    rollbackVideo: async (_guildId, _channelId, videoId) => { claimed.delete(videoId); rows.delete(videoId); },
    pendingDeliveries: createYouTubePendingDeliveries(model, fn => fn()),
    recordChannelSuccess: async () => undefined,
    recordChannelError: async () => undefined,
    disableNotificationsForChannelError: async () => ({}),
    removeRouteForChannelError: async () => ({}),
    resolveOutboundChannel: async ({ channelId }) => ({
      abort: false,
      channel: {
        id: String(channelId),
        send: async () => {
          if (failing.has(String(channelId))) throw new Error("Discord 503");
          sent.push(String(channelId));
          return {};
        }
      }
    }),
    transientErrorMessage: error => String(error),
    GUILD_PROCESS_CONCURRENCY: 1,
    FETCH_CONCURRENCY: 1,
    youtubeBatchDelayMs: 0,
    now: () => new Date("2026-06-25T06:00:00.000Z")
  });
  const run = () => service.checkForYouTube({ user: { id: "bot" }, channels: { fetch: async () => null } });
  return { run, sent, failing, rows, claimed, guild, state };
}

test("YouTube: canalul ratat primeste videoclipul la verificarea urmatoare, fara duplicat in celelalte", async () => {
  const { run, sent, failing, rows } = harness(["a", "b"]);
  failing.add("b");
  await run();
  assert.deepEqual(sent, ["a"]);
  assert.deepEqual(rows.get(video.videoId), ["b"]);

  await run();
  assert.deepEqual(rows.get(video.videoId), ["b"], "cat timp canalul pica, livrarea ramane in asteptare");

  failing.clear();
  await run();
  await run();
  assert.deepEqual(sent, ["a", "b"]);
  assert.equal(rows.size, 0);
});

test("YouTube: o reincercare intrerupta de pagina videoclipului ramane in asteptare", async () => {
  const { run, sent, failing, rows, claimed, state } = harness(["a", "b"]);
  failing.add("b");
  await run();
  failing.clear();
  state.metadataFails = true;
  await run();
  assert.deepEqual(rows.get(video.videoId), ["b"]);
  assert.equal(claimed.has(video.videoId), true, "videoclipul livrat partial nu redevine nou");
  state.metadataFails = false;
  await run();
  assert.deepEqual(sent, ["a", "b"]);
});

test("YouTube: o destinatie scoasa intre timp nu mai este reincercata", async () => {
  const { run, sent, failing, guild } = harness(["a", "b"]);
  failing.add("b");
  await run();
  failing.clear();
  guild.youtubeChannelRoutes = [{ channelId: channel.channelId, discordChannelIds: ["a"] }];
  await run();
  assert.deepEqual(sent, ["a"]);
});

test("destinatiile ramase nu se pierd cand raspunsul bazei de date la preluarea lor se pierde", async () => {
  let pending: unknown = ["canal-2"];
  const deliveries = createYouTubePendingDeliveries({
    find: () => ({ lean: async () => [] }),
    async updateOne(_filter, update) {
      if ("$unset" in update) {
        pending = null;
        throw new Error("raspuns pierdut");
      }
      pending = recordOf(update.$set).pendingDestinationIds;
      return { matchedCount: 1, modifiedCount: 1 };
    }
  }, fn => fn());
  await assert.rejects(deliveries.take("g1", { channelId: "c", videoId: "v" }, ["canal-2"]), /raspuns pierdut/);
  assert.deepEqual(pending, ["canal-2"], "verificarea urmatoare le reincearca");
});
