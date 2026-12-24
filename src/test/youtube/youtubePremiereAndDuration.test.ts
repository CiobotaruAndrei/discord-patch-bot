import test from "node:test";
import assert from "node:assert/strict";
import { channel, createYouTubeNotificationService, sequentialRunConcurrent, video, type ServiceDeps, noPendingDeliveries } from "../youtubeServiceTestKit.js";
import { videoPassesYouTubeFilters } from "../../features/youtube/youtubeSource.js";
import type { YouTubeVideoMetadata } from "../../features/youtube/youtubeTypes.js";

const FILTERS = { excludeShorts: true, excludeLives: true, excludePremieres: true, minDurationSeconds: 61 };

function harness(pages: YouTubeVideoMetadata[], titleWords: string[] = []) {
  const seen = new Set<string>();
  const errors: string[] = [];
  let sent = 0;
  let metadataCalls = 0;
  const service = createYouTubeNotificationService({
    listActiveGuilds: async () => [{
      _id: "g1",
      youtubeChannels: [channel],
      youtubeNotificationChannelId: "discord",
      youtubeNotificationsEnabled: true,
      youtubeFilters: FILTERS,
      youtubeTitleIncludeWords: titleWords
    }],
    logger: () => undefined,
    runConcurrent: sequentialRunConcurrent,
    fetchYouTubeFeed: async () => [video],
    fetchYouTubeVideoMetadata: async () => { metadataCalls++; return pages.shift() ?? { durationSeconds: 300, isShort: false, isLive: false, isPremiere: false }; },
    videoPassesYouTubeFilters,
    claimVideo: async (_guildId, _channelId, videoId) => {
      if (seen.has(videoId)) return false;
      seen.add(videoId);
      return true;
    },
    rollbackVideo: async (_guildId, _channelId, videoId) => { seen.delete(videoId); },
    pendingDeliveries: noPendingDeliveries,
    recordChannelSuccess: async () => undefined,
    recordChannelError: async (_guildId, _channel, message) => { errors.push(message); },
    disableNotificationsForChannelError: async () => ({}),
    removeRouteForChannelError: async () => ({}),
    resolveOutboundChannel: async () => ({ abort: false, channel: { id: "discord", send: async () => { sent++; return {}; } } }),
    transientErrorMessage: error => String(error),
    youtubeBatchDelayMs: 0,
    now: () => new Date("2026-06-25T06:00:00.000Z"),
    sleepIfPositive: async () => undefined,
    GUILD_PROCESS_CONCURRENCY: 1,
    FETCH_CONCURRENCY: 1
  } satisfies ServiceDeps);
  const run = () => service.checkForYouTube({ user: { id: "bot" }, channels: { fetch: async () => null } });
  return { run, errors, sent: () => sent, metadataCalls: () => metadataCalls };
}

test("o premiera programata este evitata, dar videoclipul se posteaza dupa difuzare", async () => {
  const h = harness([{ durationSeconds: 0, isShort: false, isLive: false, isPremiere: true }]);
  await h.run();
  assert.equal(h.sent(), 0);
  await h.run();
  assert.equal(h.sent(), 1);
  await h.run();
  assert.equal(h.sent(), 1);
  assert.deepEqual(h.errors, []);
});

test("un live ramane evitat definitiv", async () => {
  const h = harness([{ durationSeconds: 0, isShort: false, isLive: true, isPremiere: false }]);
  await h.run();
  await h.run();
  assert.equal(h.sent(), 0);
  assert.equal(h.metadataCalls(), 1);
});

test("fara durata in pagina, videoclipul nu se pierde: eroarea se vede si se reincearca", async () => {
  const h = harness([{ durationSeconds: null, isShort: false, isLive: false, isPremiere: false }]);
  await h.run();
  assert.equal(h.sent(), 0);
  assert.match(h.errors.join(), /nu a returnat durata/);
  await h.run();
  assert.equal(h.sent(), 1);
});

test("filtrul de titlu se aplica inainte de descarcarea paginii videoclipului", async () => {
  const h = harness([], ["cuvant absent"]);
  await h.run();
  assert.equal(h.sent(), 0);
  assert.equal(h.metadataCalls(), 0);
});
