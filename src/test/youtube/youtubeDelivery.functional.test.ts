import test from "node:test";
import assert from "node:assert/strict";
import { createOutboundChannelResolver } from "../../features/notification-delivery/outboundChannel.js";
import { channel, createYouTubeNotificationService, sequentialRunConcurrent, video, type ServiceDeps, noPendingDeliveries } from "../youtubeServiceTestKit.js";

const client = { user: { id: "bot" }, channels: { fetch: async () => null } };
const guild = { _id: "g1", youtubeChannels: [channel], youtubeNotificationChannelId: "main", youtubeNotificationsEnabled: true };
const metadata = { durationSeconds: 120, isShort: false, isLive: false, isPremiere: false };

function deliveryHarness(overrides: Partial<ServiceDeps> = {}) {
  const sentTitles: string[] = [];
  const rolledBack: string[] = [];
  const channelErrors: string[] = [];
  const service = createYouTubeNotificationService({
    listActiveGuilds: async () => [guild],
    logger: () => undefined,
    runConcurrent: sequentialRunConcurrent,
    fetchYouTubeFeed: async () => [video],
    fetchYouTubeVideoMetadata: async () => metadata,
    videoPassesYouTubeFilters: () => true,
    claimVideo: async () => true,
    rollbackVideo: async (_guildId, _channelId, videoId) => { rolledBack.push(videoId); },
    pendingDeliveries: noPendingDeliveries,
    recordChannelSuccess: async () => undefined,
    recordChannelError: async (_guildId, _channel, message) => { channelErrors.push(message); },
    disableNotificationsForChannelError: async () => ({}),
    removeRouteForChannelError: async () => ({}),
    resolveOutboundChannel: async () => ({
      abort: false,
      channel: { id: "main", send: async payload => { sentTitles.push(...(payload.embeds ?? []).map(embed => String(embed.title))); return {}; } }
    }),
    transientErrorMessage: error => String(error),
    GUILD_PROCESS_CONCURRENCY: 1,
    FETCH_CONCURRENCY: 1,
    youtubeBatchDelayMs: 0,
    now: () => new Date("2026-06-25T06:00:00.000Z"),
    ...overrides
  });
  return { service, sentTitles, rolledBack, channelErrors };
}

test("YouTube: cand trimiterea esueaza, videoclipul revendicat este eliberat ca sa poata fi reincercat", async () => {
  const { service, rolledBack } = deliveryHarness({
    resolveOutboundChannel: async () => ({ abort: false, channel: { id: "main", send: async () => { throw new Error("Discord send esuat"); } } })
  });
  await service.checkForYouTube(client);
  assert.deepEqual(rolledBack, [video.videoId]);
});

test("YouTube: un rollback care esueaza este raportat, nu inghitit", async () => {
  const reported: Array<{ kind: string; itemId: string; guildId: string }> = [];
  const { service } = deliveryHarness({
    resolveOutboundChannel: async () => ({ abort: false, channel: { id: "main", send: async () => { throw new Error("Discord send esuat"); } } }),
    rollbackVideo: async () => { throw new Error("mongo down"); },
    reportRollbackFailure: context => { reported.push({ kind: context.kind, itemId: context.itemId, guildId: context.guildId }); }
  });
  await service.checkForYouTube(client);
  assert.deepEqual(reported, [{ kind: "youtube", itemId: video.videoId, guildId: "g1" }]);
});

test("YouTube: un videoclip cu pagina defecta nu opreste livrarea celorlalte", async () => {
  const { service, sentTitles, rolledBack, channelErrors } = deliveryHarness({
    fetchYouTubeFeed: async () => [{ ...video, videoId: "badbadbad11", title: "Defect" }, { ...video, videoId: "goodgood111", title: "Bun" }],
    fetchYouTubeVideoMetadata: async item => {
      if (item.videoId === "badbadbad11") throw new Error("metadata HTML invalid");
      return metadata;
    }
  });
  await service.checkForYouTube(client);
  assert.deepEqual(sentTitles, ["Bun"]);
  assert.deepEqual(rolledBack, ["badbadbad11"]);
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
    videoPassesYouTubeFilters: () => true,
    claimVideo: async () => true,
    rollbackVideo: async () => undefined,
    pendingDeliveries: noPendingDeliveries,
    recordChannelSuccess: async () => undefined,
    recordChannelError: async () => undefined,
    disableNotificationsForChannelError: async () => ({}),
    removeRouteForChannelError: async () => ({}),
    resolveOutboundChannel: async () => ({
      abort: false,
      channel: {
        id: "main",
        honorsAvailableAt: true,
        send: async (payload, meta) => {
          counts.push(payload.embeds?.length ?? 0);
          availableAt.push(meta?.availableAt?.getTime());
          return {};
        }
      }
    }),
    transientErrorMessage: error => String(error),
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

test("YouTube fara coada de trimitere: pleaca un singur lot, iar restul asteapta verificarea urmatoare fara sa tina ciclul pe loc", async () => {
  const sizes: number[] = [];
  const videos = Array.from({ length: 11 }, (_, index) => ({ ...video, videoId: `${String(index).padStart(10, "0")}x` }));
  const { service, rolledBack } = deliveryHarness({
    fetchYouTubeFeed: async () => videos,
    resolveOutboundChannel: createOutboundChannelResolver({ logger: () => undefined, canSendEmbeds: () => true, acquireSendSlot: async () => undefined }),
    youtubeBatchDelayMs: 600000
  });
  const discord = {
    user: { id: "bot" },
    channels: { fetch: async () => ({ id: "main", send: async (payload: { embeds?: unknown[] }) => { sizes.push(payload.embeds?.length ?? 0); return {}; } }) }
  };
  await service.processGuild(discord, guild, new Map([[channel.channelId, { videos, error: "" }]]), () => false);
  assert.deepEqual(sizes, [5]);
  assert.equal(rolledBack.length, videos.length - 5);
});
