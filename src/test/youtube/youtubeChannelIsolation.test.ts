import test from "node:test";
import assert from "node:assert/strict";
import { channel, createYouTubeNotificationService, sequentialRunConcurrent, video, type ServiceDeps, noPendingDeliveries } from "../youtubeServiceTestKit.js";

const secondChannel = { ...channel, channelId: "UC-al-doilea", channelName: "Al doilea" };
const guild = {
  _id: "g1",
  youtubeChannels: [channel, secondChannel],
  youtubeNotificationChannelId: "discord-g1",
  youtubeNotificationsEnabled: true
};
const client = { user: { id: "bot" }, channels: { fetch: async () => null } };

function makeService(brokenChannels: readonly string[]) {
  const sent: string[] = [];
  const claimed: string[] = [];
  const warnings: string[] = [];
  const service = createYouTubeNotificationService({
    listActiveGuilds: async () => [guild],
    logger: (_level, _context, message) => { warnings.push(message); },
    runConcurrent: sequentialRunConcurrent,
    fetchYouTubeFeed: async source => [{ ...video, videoId: `video-${source.channelId}`, title: `video-${source.channelId}` }],
    fetchYouTubeVideoMetadata: async () => ({ durationSeconds: 120, isShort: false, isLive: false, isPremiere: false }),
    videoPassesYouTubeFilters: () => true,
    claimVideo: async (_guildId, channelId, videoId) => {
      if (brokenChannels.includes(channelId)) throw new Error("mongo indisponibil");
      claimed.push(videoId);
      return true;
    },
    rollbackVideo: async () => undefined,
    pendingDeliveries: noPendingDeliveries,
    recordChannelSuccess: async () => undefined,
    recordChannelError: async () => undefined,
    disableNotificationsForChannelError: async () => ({}),
    removeRouteForChannelError: async () => ({}),
    resolveOutboundChannel: async () => ({
      abort: false,
      channel: { id: "discord-g1", send: async payload => { for (const embed of payload.embeds ?? []) sent.push(String(embed.title)); return {}; } }
    }),
    transientErrorMessage: error => String(error),
    youtubeBatchDelayMs: 0,
    now: () => new Date("2026-06-25T06:00:00.000Z"),
    sleepIfPositive: async () => undefined,
    GUILD_PROCESS_CONCURRENCY: 1,
    FETCH_CONCURRENCY: 1
  } satisfies ServiceDeps);
  return { service, sent, claimed, warnings };
}

test("YouTube: o eroare la un canal nu pierde videoclipurile deja revendicate de la celelalte", async () => {
  const { service, sent, claimed, warnings } = makeService([secondChannel.channelId]);
  await service.checkForYouTube(client);
  assert.deepEqual(claimed, [`video-${channel.channelId}`]);
  assert.deepEqual(sent, claimed, "ce a fost marcat ca vazut trebuie sa si ajunga in Discord");
  assert.match(warnings.join(" "), /UC-al-doilea/);
});

test("YouTube: cand niciun canal nu poate fi procesat, esecul ramane vizibil", async () => {
  const { service, sent } = makeService([channel.channelId, secondChannel.channelId]);
  await assert.rejects(service.checkForYouTube(client), /mongo indisponibil/);
  assert.deepEqual(sent, []);
});
