import test from "node:test";
import assert from "node:assert/strict";

import type { InteractionPayload } from "../../features/youtube/commands/youtubeCommandTypes.js";
import { sendYouTubePages, youTubeListLines, youTubeRouteLines } from "../../features/youtube/commands/youtubePresentation.js";
import { itemAt } from "../itemAt.js";

function contentOf(payload: InteractionPayload): string {
  return typeof payload === "string" ? payload : payload.content ?? "";
}

test("sendYouTubePages: o lista YouTube lunga se imparte in pagini, followUp foloseste flag-ul ephemeral (audit #2)", async () => {
  const edits: InteractionPayload[] = [];
  const followUps: InteractionPayload[] = [];
  const lines = Array.from({ length: 30 }, (_unused, index) => `ruta-numarul-${index}-` + "z".repeat(80));

  await sendYouTubePages(
    { followUp: async payload => { followUps.push(payload); return payload; } },
    async payload => { edits.push(payload); return payload; },
    64,
    lines,
    "gol"
  );

  assert.equal(edits.length, 1, "prima pagina merge prin safeEdit");
  assert.ok(followUps.length >= 1, "restul paginilor merg prin followUp - lista nu e taiata");
  assert.ok(followUps.every(payload => typeof payload !== "string" && payload.flags === 64), "followUp-urile raman ephemeral prin flag");
  const combined = contentOf(itemAt(edits, 0)) + "\n" + followUps.map(contentOf).join("\n");
  for (let index = 0; index < 30; index++) {
    assert.ok(combined.includes(`ruta-numarul-${index}-`), `ruta ${index} trebuie sa fie vizibila pe o pagina`);
  }
});

test("sendYouTubePages: o lista goala afiseaza mesajul gol intr-o singura pagina (audit #2)", async () => {
  const edits: InteractionPayload[] = [];
  const followUps: InteractionPayload[] = [];

  await sendYouTubePages(
    { followUp: async payload => { followUps.push(payload); return payload; } },
    async payload => { edits.push(payload); return payload; },
    64,
    [],
    "nu exista nimic"
  );

  assert.equal(edits.length, 1);
  assert.equal(followUps.length, 0);
  assert.equal(contentOf(itemAt(edits, 0)), "nu exista nimic");
});

test("youTubeListLines / youTubeRouteLines: fara canale/rute returneaza lista goala (mesajul gol e adaugat de sender)", () => {
  assert.deepEqual(youTubeListLines(null), []);
  assert.deepEqual(youTubeRouteLines(null), []);
});

test("un nume de canal YouTube cu caractere Markdown apare exact cum este in lista si la rute", () => {
  const settings = {
    _id: "g1",
    youtubeChannels: [{
      channelId: "UC1", channelName: "Dev*Log_RO", channelUrl: "https://www.youtube.com/channel/UC1", subscribedAt: new Date(0),
      lastError: { message: "raspuns *gol*", at: new Date(0) }
    }],
    youtubeChannelRoutes: [{ channelId: "UC1", discordChannelIds: ["1"] }]
  };

  assert.match(itemAt(youTubeListLines(settings), 1), /\*\*Dev\\\*Log\\_RO\*\*/);
  assert.match(itemAt(youTubeListLines(settings), 1), /raspuns \\\*gol\\\*/);
  assert.match(itemAt(youTubeRouteLines(settings), 0), /\*\*Dev\\\*Log\\_RO\*\*/);
});
