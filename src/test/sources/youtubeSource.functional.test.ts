import { createYouTubeSource, normalizeYouTubeInput, parseLengthSeconds } from "../../sources/youtube/youtubeSource.js";
import { videoPassesYouTubeFilters } from "../../features/youtube/youtubeVideoFilters.js";
import test from "node:test";
import assert from "node:assert/strict";
import { load as cheerioLoad } from "cheerio";
import { itemAt } from "../itemAt.js";
import { requiredText } from "../requiredValues.js";



const channelId = "UC1234567890123456789012";
const feedXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>yt:video:abcdefghijk</id>
    <yt:videoId>abcdefghijk</yt:videoId>
    <yt:channelId>${channelId}</yt:channelId>
    <title>Videoclip nou</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=abcdefghijk"/>
    <published>2026-06-24T06:00:00+00:00</published>
  </entry>
</feed>`;

test("YouTube source rezolva @handle si normalizeaza identitatea canalului", async () => {
  const requested: string[] = [];
  const source = createYouTubeSource({
    httpReq: async (_method, url) => {
      requested.push(url);
      return {
        data: `<html><head><meta itemprop="channelId" content="${channelId}"><meta property="og:title" content="Canal Test"></head></html>`
      };
    },
    safeCheerioLoad: html => cheerioLoad(requiredText(html))
  });
  const resolved = await source.resolveYouTubeChannel("@canal-test");
  assert.equal(requested[0], "https://www.youtube.com/@canal-test");
  assert.deepEqual(resolved, {
    channelId,
    channelName: "Canal Test",
    channelUrl: `https://www.youtube.com/channel/${channelId}`
  });
});

test("YouTube source parseaza feed-ul oficial si construieste thumbnail stabil", async () => {
  const source = createYouTubeSource({
    httpReq: async () => ({ data: feedXml }),
    safeCheerioLoad: html => cheerioLoad(requiredText(html))
  });
  const videos = await source.fetchYouTubeFeed({
    channelId,
    channelName: "Canal Test"
  });
  assert.equal(videos.length, 1);
  assert.equal(itemAt(videos, 0).videoId, "abcdefghijk");
  assert.equal(itemAt(videos, 0).title, "Videoclip nou");
  assert.equal(itemAt(videos, 0).thumbnail, "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg");
});

test("YouTube metadata detecteaza durata, Shorts, live si premiere", async () => {
  const pages = [
    `{"lengthSeconds":"45","isShort":true}`,
    `{"lengthSeconds":"3600","isLiveContent":true}`,
    `{"lengthSeconds":"600","isPremiere":true,"isLiveContent":true}`
  ];
  const source = createYouTubeSource({
    httpReq: async () => ({ data: pages.shift() || "" }),
    safeCheerioLoad: html => cheerioLoad(requiredText(html))
  });
  const video = {
    videoId: "abcdefghijk",
    channelId,
    channelName: "Canal Test",
    title: "Video",
    link: "https://www.youtube.com/watch?v=abcdefghijk",
    publishedAt: "",
    thumbnail: ""
  };
  assert.deepEqual(await source.fetchYouTubeVideoMetadata(video), {
    durationSeconds: 45,
    isShort: true,
    isLive: false,
    isPremiere: false
  });
  assert.equal((await source.fetchYouTubeVideoMetadata(video)).isLive, true);
  const premiere = await source.fetchYouTubeVideoMetadata(video);
  assert.equal(premiere.isPremiere, true);
  assert.equal(premiere.isLive, false);
});

test("Filtrele YouTube aplica Shorts, live, premiere si durata minima", () => {
  assert.equal(parseLengthSeconds(`{"lengthSeconds":"61"}`), 61);
  assert.equal(videoPassesYouTubeFilters(
    { durationSeconds: 60, isShort: true, isLive: false, isPremiere: false },
    { excludeShorts: true }
  ), false);
  assert.equal(videoPassesYouTubeFilters(
    { durationSeconds: 120, isShort: false, isLive: true, isPremiere: false },
    { excludeLives: true }
  ), false);
  assert.equal(videoPassesYouTubeFilters(
    { durationSeconds: 120, isShort: false, isLive: false, isPremiere: true },
    { excludePremieres: true }
  ), false);
  assert.equal(videoPassesYouTubeFilters(
    { durationSeconds: 60, isShort: false, isLive: false, isPremiere: false },
    { excludeShorts: false, excludeLives: false, excludePremieres: false, minDurationSeconds: 61 }
  ), false);
});

test("un link de canal scris fara https duce la canalul lui, nu la un handle inventat", () => {
  for (const input of ["youtube.com/@canal-test", "www.youtube.com/@canal-test", "http://m.youtube.com/@canal-test"]) {
    assert.equal(normalizeYouTubeInput(input).pageUrl, "https://www.youtube.com/@canal-test");
  }
  assert.equal(normalizeYouTubeInput(`youtube.com/channel/${channelId}`).directChannelId, channelId);
  assert.throws(() => normalizeYouTubeInput("https://example.com/@canal-test"), /numai link-uri youtube\.com/);
});

test("un Short mai lung de un minut ramane Short, dupa linkul din feed", async () => {
  const pages = [feedXml.replace("watch?v=abcdefghijk", "shorts/abcdefghijk"), `{"lengthSeconds":"150"}`];
  const source = createYouTubeSource({
    httpReq: async () => ({ data: pages.shift() || "" }),
    safeCheerioLoad: html => cheerioLoad(requiredText(html))
  });
  const video = itemAt(await source.fetchYouTubeFeed({ channelId, channelName: "Canal Test" }), 0);
  const metadata = await source.fetchYouTubeVideoMetadata(video);
  assert.equal(metadata.isShort, true);
  assert.equal(videoPassesYouTubeFilters(metadata, { excludeShorts: true }), false);
});

test("YouTube source citeste canalul si dintr-o pagina mult mai mare decat limita de parsare HTML", async () => {
  const requested: unknown[] = [];
  const page = `<html><head><script>${"x".repeat(900_000)}</script><title>Canal Mare - YouTube</title>`
    + `<link rel="canonical" href="https://www.youtube.com/channel/${channelId}"><meta property="og:title" content="Canal Mare"></head></html>`;
  const source = createYouTubeSource({
    httpReq: async (_method, _url, options) => { requested.push(options?.largeBody); return { data: page }; },
    safeCheerioLoad: html => cheerioLoad(requiredText(html).slice(0, 500_000))
  });
  const resolved = await source.resolveYouTubeChannel("@canal-mare");
  assert.deepEqual({ id: resolved.channelId, name: resolved.channelName }, { id: channelId, name: "Canal Mare" });
  assert.deepEqual(requested, [true], "pagina are 2-3 MB, deci cere limita mare");
});

test("un canal YouTube inexistent primeste un mesaj clar, iar alte erori raman neschimbate", async () => {
  const sourceFailingWith = (error: Error) => createYouTubeSource({
    httpReq: async () => { throw error; },
    safeCheerioLoad: html => cheerioLoad(requiredText(html))
  });
  await assert.rejects(
    sourceFailingWith(Object.assign(new Error("Request failed with status code 404"), { response: { status: 404 } })).resolveYouTubeChannel("@nu-exista"),
    /Canalul YouTube nu exista/
  );
  await assert.rejects(sourceFailingWith(new Error("timeout")).resolveYouTubeChannel("@canal"), /timeout/);
});

test("YouTube metadata deosebeste premiera de live dupa campurile din pagina reala", async () => {
  const pages = [
    `{"lengthSeconds":"0","isLive":true,"isUpcoming":true,"isLiveContent":false}`,
    `{"lengthSeconds":"0","isLive":true,"isUpcoming":true,"isLiveContent":true}`,
    `{"lengthSeconds":"213","isLiveContent":false}`
  ];
  const source = createYouTubeSource({
    httpReq: async () => ({ data: pages.shift() || "" }),
    safeCheerioLoad: html => cheerioLoad(requiredText(html))
  });
  const video = {
    videoId: "abcdefghijk", channelId, channelName: "Canal Test", title: "Video",
    link: "https://www.youtube.com/watch?v=abcdefghijk", publishedAt: "", thumbnail: ""
  };
  const kinds = [];
  for (let index = 0; index < 3; index += 1) {
    const { isLive, isPremiere } = await source.fetchYouTubeVideoMetadata(video);
    kinds.push({ isLive, isPremiere });
  }
  assert.deepEqual(kinds, [
    { isLive: false, isPremiere: true },
    { isLive: true, isPremiere: false },
    { isLive: false, isPremiere: false }
  ]);
});
