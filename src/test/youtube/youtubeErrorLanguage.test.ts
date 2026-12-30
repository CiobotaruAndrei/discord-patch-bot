import test from "node:test";
import assert from "node:assert/strict";

import { buildSourcesStatusEmbed } from "../../features/bot-status/commands/sourcesStatusView.js";
import { formatYouTubeStatus, youTubeListLines } from "../../features/youtube/commands/youtubePresentation.js";
import { inLanguage } from "../../shared/language/botLanguage.js";

const SAVED = "YouTube nu a returnat durata pentru abc; durata minima nu poate fi verificata";
const SHOWN = /YouTube returned no duration for abc; the minimum duration cannot be checked/;

test("erorile YouTube salvate se afiseaza in limba serverului", () => {
  const status = inLanguage("en", () => formatYouTubeStatus(null, [{ guildId: "g1", channelId: "c1", channelName: "Canal", message: SAVED, at: new Date(1_000) }]));
  assert.match(status, SHOWN);
  const list = inLanguage("en", () => youTubeListLines({
    _id: "g1", youtubeChannels: [{ channelId: "c1", channelName: "Canal", channelUrl: "https://youtube.com/channel/c1", subscribedAt: new Date(0), lastError: { message: SAVED, channelId: "c1", at: new Date(1_000) } }]
  }));
  assert.match(list.join("\n"), SHOWN);
  assert.ok(formatYouTubeStatus(null, [{ guildId: "g1", channelId: "c1", channelName: "Canal", message: SAVED, at: new Date(1_000) }]).includes(SAVED));
});

test("eroarea unei surse se afiseaza in limba serverului in /sources-status", () => {
  const embed = inLanguage("en", () => buildSourcesStatusEmbed(
    [{ key: "demo", name: "Demo" }],
    { fetchedAt: new Date(1_000), payload: [{ game: { key: "demo" }, latest: null, error: "Feed RSS gol pentru demo." }] },
    [], null, {}, new Date(2_000)
  ));
  assert.doesNotMatch(embed.description, /gol pentru/);
});
