import test from "node:test";
import assert from "node:assert/strict";
import { queueingChannel } from "../outboundChannelTestKit.js";
import { channel, createYouTubeNotificationService, sequentialRunConcurrent, video } from "../youtubeServiceTestKit.js";

const metadata = { durationSeconds: 120, isShort: false, isLive: false, isPremiere: false };

function harness(routes: string[]) {
  const seen = new Set<string>();
  const queued = new Set<string>();
  const sent: string[] = [];
  const failing = new Set<string>();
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
    loadSeenVideoIds: async () => seen,
    seedSeenVideos: async (_guildId, _channelId, videos) => { for (const { videoId } of videos) seen.add(videoId); },
    recordChannelSuccess: async () => undefined,
    recordChannelError: async () => undefined,
    disableNotificationsForChannelError: async () => ({}),
    removeRouteForChannelError: async () => ({}),
    resolveOutboundChannel: async ({ channelId }) => ({
      abort: false,
      channel: queueingChannel(String(channelId), async () => {
        if (failing.has(String(channelId))) throw new Error("Discord 503");
        sent.push(String(channelId));
      }, queued)
    }),
    transientErrorMessage: error => String(error),
    GUILD_PROCESS_CONCURRENCY: 1,
    FETCH_CONCURRENCY: 1,
    youtubeBatchDelayMs: 0,
    now: () => new Date("2026-06-25T06:00:00.000Z")
  });
  const run = () => service.checkForYouTube({ user: { id: "bot" }, channels: { fetch: async () => null } });
  return { run, sent, failing, seen, guild, state };
}

test("YouTube: canalul ratat primeste videoclipul la verificarea urmatoare, fara duplicat in celelalte", async () => {
  const { run, sent, failing, seen } = harness(["a", "b"]);
  failing.add("b");
  await run();
  await run();
  assert.deepEqual(sent, ["a"]);
  assert.equal(seen.size, 0, "cat timp canalul pica, videoclipul ramane in asteptare");
  failing.clear();
  await run();
  await run();
  assert.deepEqual(sent, ["a", "b"]);
  assert.deepEqual([...seen], [video.videoId]);
});

test("YouTube: o reincercare intrerupta de pagina videoclipului ramane in asteptare", async () => {
  const { run, sent, failing, state } = harness(["a", "b"]);
  failing.add("b");
  await run();
  failing.clear();
  state.metadataFails = true;
  await run();
  state.metadataFails = false;
  await run();
  assert.deepEqual(sent, ["a", "b"]);
});

test("YouTube: o destinatie scoasa intre timp nu mai este reincercata", async () => {
  const { run, sent, failing, guild, seen } = harness(["a", "b"]);
  failing.add("b");
  await run();
  failing.clear();
  guild.youtubeChannelRoutes = [{ channelId: channel.channelId, discordChannelIds: ["a"] }];
  await run();
  assert.deepEqual(sent, ["a"]);
  assert.equal(seen.size, 1);
});
