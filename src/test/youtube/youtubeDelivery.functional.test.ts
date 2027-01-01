import test from "node:test";
import assert from "node:assert/strict";
import { channel, createYouTubeNotificationService, sequentialRunConcurrent, video, type ServiceDeps } from "../youtubeServiceTestKit.js";
import { noneQueued, queueingChannel } from "../outboundChannelTestKit.js";
import { requiredText } from "../requiredValues.js";
import { errorMessage } from "../../shared/errors.js";

const client = { user: { id: "bot" }, channels: { fetch: async () => null } };
const guild = { _id: "g1", youtubeChannels: [channel], youtubeNotificationChannelId: "main", youtubeNotificationsEnabled: true };
const metadata = { durationSeconds: 120, isShort: false, isLive: false, isPremiere: false };

function deliveryHarness(overrides: Partial<ServiceDeps> = {}) {
  const sentTitles: string[] = [];
  const marked: string[] = [];
  const channelErrors: string[] = [];
  const service = createYouTubeNotificationService({
    listActiveGuilds: async () => [guild],
    logger: () => undefined,
    runConcurrent: sequentialRunConcurrent,
    fetchYouTubeFeed: async () => [video],
    fetchYouTubeVideoMetadata: async () => metadata,
    loadSeenVideoIds: async () => new Set(),
    seedSeenVideos: async (_guildId, _channelId, videos) => { marked.push(...videos.map(item => item.videoId)); },
    recordChannelSuccess: async () => undefined,
    recordChannelError: async (_guildId, _channel, message) => { channelErrors.push(message); },
    disableNotificationsForChannelError: async () => ({}),
    removeRouteForChannelError: async () => ({}),
    resolveOutboundChannel: async () => ({
      abort: false,
      channel: { id: "main", alreadyQueued: noneQueued, send: async payload => { sentTitles.push(...(payload.embeds ?? []).map(embed => requiredText(embed.title))); return {}; } }
    }),
    transientErrorMessage: error => errorMessage(error),
    GUILD_PROCESS_CONCURRENCY: 1,
    FETCH_CONCURRENCY: 1,
    youtubeBatchDelayMs: 0,
    now: () => new Date("2026-06-25T06:00:00.000Z"),
    ...overrides
  });
  return { service, sentTitles, marked, channelErrors };
}

test("YouTube: cand trimiterea esueaza, videoclipul ramane nemarcat ca sa poata fi reincercat", async () => {
  const { service, marked } = deliveryHarness({
    resolveOutboundChannel: async () => ({ abort: false, channel: { id: "main", alreadyQueued: noneQueued, send: async () => { throw new Error("Discord send esuat"); } } })
  });
  await service.checkForYouTube(client);
  assert.deepEqual(marked, []);
});

test("YouTube: un marcaj nesalvat dupa punerea in coada se completeaza la verificarea urmatoare, fara duplicat", async () => {
  const sent: unknown[] = [];
  const marked: string[] = [];
  let markFails = true;
  const channel = queueingChannel("main", async payload => { sent.push(payload); });
  const { service } = deliveryHarness({
    resolveOutboundChannel: async () => ({ abort: false, channel }),
    seedSeenVideos: async (_guildId, _channelId, videos) => {
      if (markFails && videos.length) throw new Error("bot oprit");
      marked.push(...videos.map(item => item.videoId));
    }
  });
  await assert.rejects(service.checkForYouTube(client), /bot oprit/);
  markFails = false;
  await service.checkForYouTube(client);
  assert.equal(sent.length, 1);
  assert.deepEqual(marked, [video.videoId]);
});

test("YouTube: un videoclip cu pagina defecta nu opreste livrarea celorlalte", async () => {
  const { service, sentTitles, marked, channelErrors } = deliveryHarness({
    fetchYouTubeFeed: async () => [{ ...video, videoId: "badbadbad11", title: "Defect" }, { ...video, videoId: "goodgood111", title: "Bun" }],
    fetchYouTubeVideoMetadata: async item => {
      if (item.videoId === "badbadbad11") throw new Error("metadata HTML invalid");
      return metadata;
    }
  });
  await service.checkForYouTube(client);
  assert.deepEqual(sentTitles, ["Bun"]);
  assert.deepEqual(marked, ["goodgood111"], "cel defect se reincearca");
  assert.equal(channelErrors.length, 1);
});

test("YouTube livreaza automat cel mult 5 videoclipuri per lot, esalonate prin coada, fara sa tina ciclul cron pe loc", async () => {
  const counts: number[] = [];
  const availableAt: Array<number | undefined> = [];
  const now = new Date("2026-06-25T06:00:00.000Z");
  const videos = Array.from({ length: 11 }, (_, index) => ({
    ...video,
    videoId: `${String(index).padStart(10, "0")}x`,
    title: `Videoclip ${index}`
  }));
  const service = createYouTubeNotificationService({
    listActiveGuilds: async () => [],
    logger: () => undefined,
    runConcurrent: sequentialRunConcurrent,
    fetchYouTubeFeed: async () => videos,
    fetchYouTubeVideoMetadata: async () => ({
      durationSeconds: 120,
      isShort: false,
      isLive: false,
      isPremiere: false
    }),
    loadSeenVideoIds: async () => new Set(),
    seedSeenVideos: async () => undefined,
    recordChannelSuccess: async () => undefined,
    recordChannelError: async () => undefined,
    disableNotificationsForChannelError: async () => ({}),
    removeRouteForChannelError: async () => ({}),
    resolveOutboundChannel: async () => ({
      abort: false,
      channel: {
        id: "main",
        alreadyQueued: noneQueued,
        send: async (payload, meta) => {
          counts.push(payload.embeds?.length ?? 0);
          availableAt.push(meta?.availableAt?.getTime());
          return {};
        }
      }
    }),
    transientErrorMessage: error => errorMessage(error),
    GUILD_PROCESS_CONCURRENCY: 1,
    FETCH_CONCURRENCY: 1,
    youtubeBatchDelayMs: 600000,
    now: () => now
  } satisfies ServiceDeps);
  await service.processGuild(
    { user: { id: "bot" }, channels: { fetch: async () => null } },
    {
      _id: "g1",
      youtubeChannels: [channel],
      youtubeNotificationChannelId: "main",
      youtubeNotificationsEnabled: true
    },
    new Map([[channel.channelId, { videos, error: "" }]]),
    () => false
  );
  assert.deepEqual(counts, [5, 5, 1]);
  assert.deepEqual(availableAt, [0, 1, 2].map(index => now.getTime() + index * 600000));
});

