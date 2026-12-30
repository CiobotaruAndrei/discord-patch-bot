import test from "node:test";
import assert from "node:assert/strict";
import { createYouTubeMetadataResolver } from "../../features/youtube/youtubeMetadataResolver.js";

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
