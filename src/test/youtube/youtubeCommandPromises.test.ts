import test from "node:test";
import assert from "node:assert/strict";

import { videoPassesYouTubeFilters } from "../../features/youtube/youtubeSource.js";
import { videoPassesYouTubeTitleFilter } from "../../features/youtube/youtubeDeliveryPolicy.js";
import { createHarness, makeInteraction } from "../youtubeInteractionTestKit.js";
import { textOf } from "../../shared/unknownValues.js";
import { valueAt } from "../recordedValuePath.js";

const CHANNEL = "UC1234567890123456789012";
const CHECKED_AT = new Date("2026-12-22T10:00:00Z");
const STAMP = `<t:${CHECKED_AT.getTime() / 1000}:R>`;
const SETTINGS = {
  youtubeChannels: [{
    channelId: CHANNEL, channelName: "Canal Test", channelUrl: "https://www.youtube.com/x",
    subscribedAt: CHECKED_AT, lastCheckedAt: CHECKED_AT, lastError: { message: "feed indisponibil", at: CHECKED_AT }
  }],
  youtubeNotificationsEnabled: true,
  youtubeNotificationChannelId: "discord-1",
  youtubeChannelRoutes: [{ channelId: CHANNEL, discordChannelIds: ["d1", "d2"] }],
  youtubeTitleIncludeWords: ["patch", "update"]
};

async function run(options: Parameters<typeof makeInteraction>[0]) {
  const harness = createHarness(SETTINGS, 3, false, 0, {
    youtubeErrors: [{ channelId: CHANNEL, channelName: "Canal Test", message: "feed indisponibil", at: CHECKED_AT }]
  });
  await harness.handler.handleYouTubeInteraction(makeInteraction(options));
  const reply = harness.replies[0];
  return { ...harness, text: typeof reply === "string" ? reply : textOf(valueAt(reply, "content")) };
}

test("/youtube list si /youtube status arata verificarea, erorile si filtrele", async () => {
  const list = await run({ subcommand: "list" });
  assert.match(list.text, /Canal Test/);
  assert.ok(list.text.includes(STAMP));
  assert.match(list.text, /ultima eroare: feed indisponibil/);

  for (const options of [{ subcommand: "status" }, { group: "notify", subcommand: "status" }]) {
    const { text } = await run(options);
    for (const expected of ["notificari: ON", "canal Discord: <#discord-1>", "canale urmarite: 1", `ultima verificare: ${STAMP}`, "erori recente: 1", "filtru Shorts: ON", "filtre titlu: 2"]) {
      assert.ok(text.includes(expected), `${options.subcommand} nu arata „${expected}”`);
    }
  }
});

test("/youtube notify off opreste postarile fara sa atinga lista de canale", async () => {
  const { writes, text } = await run({ group: "notify", subcommand: "off" });
  assert.equal(writes.length, 1);
  assert.deepEqual(valueAt(writes[0].update, "$set"), { youtubeNotificationsEnabled: false });
  assert.match(text, /raman salvate/);
});

test("/youtube channel-route list arata toate rutele speciale", async () => {
  const { text } = await run({ group: "channel-route", subcommand: "list" });
  assert.match(text, /\*\*Canal Test\*\*: <#d1>, <#d2>/);
});

test("/youtube title-filter remove elimina o valoare, iar clear goleste lista", async () => {
  const removed = await run({ group: "remove", subcommand: "title-filter", strings: { word: "patch", cuvant: "patch", text: "patch" } });
  assert.equal(removed.writes.length, 1);
  assert.match(JSON.stringify(removed.writes[0].update), /"\$pull":\{"youtubeTitleIncludeWords":"patch"\}/);

  const cleared = await run({ group: "title-filter", subcommand: "clear" });
  assert.deepEqual(valueAt(cleared.writes[0].update, "$set", "youtubeTitleIncludeWords"), []);
  const video = { videoId: "v", channelId: CHANNEL, channelName: "Canal Test", title: "Orice titlu", link: "", publishedAt: "", thumbnail: "" };
  assert.equal(videoPassesYouTubeTitleFilter(video, ["patch"]), false);
  assert.equal(videoPassesYouTubeTitleFilter(video, []), true, "lista goala nu mai restrictioneaza titlul");
});

test("durata minima YouTube 0 nu respinge niciun videoclip", () => {
  const clip = { durationSeconds: 1, isShort: false, isLive: false, isPremiere: false };
  assert.equal(videoPassesYouTubeFilters(clip, { minDurationSeconds: 30 }), false);
  assert.equal(videoPassesYouTubeFilters(clip, { minDurationSeconds: 0 }), true);
});
