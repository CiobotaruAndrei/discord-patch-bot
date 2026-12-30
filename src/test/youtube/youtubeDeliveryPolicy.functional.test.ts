import test from "node:test";
import assert from "node:assert/strict";

import {
  MAX_YOUTUBE_ROUTE_DESTINATIONS,
  isAnnounceableYouTubeVideo,
  isRecentYouTubeVideo,
  normalizeYouTubeTitleWord,
  parseDiscordChannelReference,
  renderYouTubeMessageTemplate,
  videoPassesYouTubeTitleFilter,
  youtubeDestinationIds
} from "../../features/youtube/youtubeDeliveryPolicy.js";
import { YOUTUBE_FUTURE_SKEW_MS, isFutureYouTubeVideo } from "../../features/youtube/youtubeDeliveryPolicy.js";

const channel = {
  channelId: "UC123",
  channelName: "Creator",
  channelUrl: "https://www.youtube.com/channel/UC123",
  subscribedAt: new Date()
};

const video = {
  videoId: "abcdefghijk",
  channelId: channel.channelId,
  channelName: channel.channelName,
  title: "Patch Notes 2.0",
  link: "https://www.youtube.com/watch?v=abcdefghijk",
  publishedAt: "2026-06-24T06:00:00.000Z",
  thumbnail: ""
};

test("politica YouTube reda variabilele sablonului", () => {
  assert.equal(
    renderYouTubeMessageTemplate("{channel}: {title} {url}", channel, video),
    "Creator: Patch Notes 2.0 https://www.youtube.com/watch?v=abcdefghijk"
  );
  assert.match(renderYouTubeMessageTemplate(null, channel, video), /Videoclip nou de la Creator/);
});

test("politica YouTube aplica filtrul inclusiv fara sensibilitate la litere", () => {
  assert.equal(normalizeYouTubeTitleWord("  PATCH   Notes "), "patch notes");
  assert.equal(videoPassesYouTubeTitleFilter(video, ["patch notes"]), true);
  assert.equal(videoPassesYouTubeTitleFilter(video, ["trailer"]), false);
  assert.equal(videoPassesYouTubeTitleFilter(video, []), true);
});

test("politica YouTube limiteaza continutul la ultima luna", () => {
  const now = new Date("2026-06-25T06:00:00.000Z");
  assert.equal(isRecentYouTubeVideo(video, now), true);
  assert.equal(isRecentYouTubeVideo({ ...video, publishedAt: "2026-04-01T06:00:00.000Z" }, now), false);
});

test("politica YouTube prefera rutele speciale si valideaza referintele Discord", () => {
  assert.deepEqual(youtubeDestinationIds({
    _id: "g1",
    youtubeNotificationChannelId: "main",
    youtubeChannelRoutes: [{ channelId: "UC123", discordChannelIds: ["route", "route"] }]
  }, "UC123"), ["route"]);
  assert.deepEqual(youtubeDestinationIds({
    _id: "g1",
    youtubeNotificationChannelId: "main"
  }, "UC123"), ["main"]);
  assert.equal(parseDiscordChannelReference("<#123456789012345678>"), "123456789012345678");
  assert.equal(parseDiscordChannelReference("invalid"), null);
});

test("politica YouTube limiteaza fanout-ul la livrare chiar daca datele vechi/corupte au mai multe rute decat limita", () => {
  const manyDestinations = Array.from({ length: 20 }, (_value, index) => `route-${index}`);
  const result = youtubeDestinationIds({
    _id: "g1",
    youtubeNotificationChannelId: "main",
    youtubeChannelRoutes: [{ channelId: "UC123", discordChannelIds: manyDestinations }]
  }, "UC123");
  assert.equal(result.length, MAX_YOUTUBE_ROUTE_DESTINATIONS, "livrarea foloseste cel mult limita, nu toate cele 20 din DB");
  assert.deepEqual(result, manyDestinations.slice(0, MAX_YOUTUBE_ROUTE_DESTINATIONS), "pastreaza primele destinatii, in ordine");
});

test("sablonul YouTube pastreaza titlurile cu $ exact si nu depaseste limita unui mesaj Discord", () => {
  const pricey = { ...video, title: "Win $$$ now, only $& today" };
  assert.equal(renderYouTubeMessageTemplate("{title}", channel, pricey), pricey.title);
  const long = renderYouTubeMessageTemplate("{title}".repeat(140), channel, { ...video, title: "x".repeat(100) });
  assert.equal(long.length, 2000, "peste 2000 de caractere Discord respinge mesajul, iar livrarea s-ar relua la fiecare ciclu");
});

test("un canal refacut dintr-un backup anunta doar videoclipurile de dupa refacere", () => {
  const now = new Date("2026-06-25T06:00:00Z");
  const restored = { ...channel, announceAfter: "2026-06-24T12:00:00Z" };
  assert.equal(isAnnounceableYouTubeVideo(channel, video, now), true);
  assert.equal(isAnnounceableYouTubeVideo(restored, video, now), false);
  assert.equal(isAnnounceableYouTubeVideo(restored, { ...video, publishedAt: "2026-06-24T13:00:00Z" }, now), true);
});

test("politica YouTube tolereaza skew mic de ceas si marcheaza clipurile viitoare separat", () => {
  const now = new Date("2026-12-18T12:00:00.000Z");
  const slightFuture = {
    videoId: "v1",
    channelId: "c1",
    channelName: "Test Channel",
    title: "Test",
    link: "https://www.youtube.com/watch?v=v1",
    publishedAt: new Date(now.getTime() + YOUTUBE_FUTURE_SKEW_MS - 1000).toISOString(),
    updatedAt: now.toISOString(),
    thumbnail: ""
  };
  const farFuture = {
    ...slightFuture,
    videoId: "v2",
    publishedAt: new Date(now.getTime() + YOUTUBE_FUTURE_SKEW_MS + 60_000).toISOString()
  };

  assert.equal(isFutureYouTubeVideo(slightFuture, now), false);
  assert.equal(isRecentYouTubeVideo(slightFuture, now), true);
  assert.equal(isFutureYouTubeVideo(farFuture, now), true);
  assert.equal(isRecentYouTubeVideo(farFuture, now), false);
});
