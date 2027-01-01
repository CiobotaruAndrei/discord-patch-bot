import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { everydayValue } from "./optionValues.js";
import { listOf, recordOf } from "../../shared/unknownValues.js";
import { itemAt } from "../itemAt.js";

const ready = mongoIsReachable("discord-patch-bot-itest-add-remove");
let simulation: CommandSimulation | undefined;

const CATALOG_NAMES = ["dbd", "DBD", " dbd ", "Dead by Daylight", "dead by daylight"];
const WAYS_TO_NAME_A_GAME = [...CATALOG_NAMES, "Hades II"];
const PAIRS = [
  { add: "set add games", remove: "set remove games", option: "joc", saved: "guilds.enabledGames" },
  { add: "add watchlist", remove: "remove watchlist", option: "joc", saved: "guilds.enabledGames" },
  { add: "add price-alert", remove: "remove price-alert", option: "joc", saved: "guilds.priceAlerts" },
  { add: "watchlist-game add", remove: "watchlist-game delete", option: "game", saved: "guilds.watchlistGameSuggestions" },
  { add: "add watchlist-game", remove: "delete watchlist-game", option: "game", saved: "guilds.watchlistGameSuggestions" },
  { add: "future-release add", remove: "future-release delete", option: "game", saved: "guildFutureReleaseState.futureReleaseGames" },
  { add: "personal-price-alert add", remove: "personal-price-alert remove", option: "joc", saved: "personalPriceAlerts" }
];

async function savedItems(saved: string): Promise<number> {
  const [collection = "", field] = saved.split(".");
  const documents = await mongoose.connection.collection(collection).find().toArray();
  return field ? documents.reduce((total, document) => total + listOf(recordOf(document)[field]).length, 0) : documents.length;
}

test("ce se adauga cu un cuvant se poate scoate cu acelasi cuvant", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  const sim = simulation = await startCommandSimulation();
  const run = async (path: string, option: string, word: string): Promise<string> => {
    const command = sim.commands.find(item => item.path === path);
    assert.ok(command, path);
    return (await sim.run(command, (item, resolved) => item.name === option ? word : everydayValue(path, item, sim.guild, resolved))).texts.join(" ");
  };
  const stuck: string[] = [];
  const added = new Set<string>();
  for (const { add, remove, option, saved } of PAIRS) {
    for (const word of WAYS_TO_NAME_A_GAME) {
      await mongoose.connection.collection(itemAt(saved.split("."), 0)).deleteMany({});
      sim.forgetCachedSettings();
      await run(add, option, word);
      if (await savedItems(saved) === 0) continue;
      added.add(`${add} ${word}`);
      const answer = await run(remove, option, word);
      if (await savedItems(saved) > 0) stuck.push(`/${remove} ${option}:${word} -> ${answer}`);
    }
  }
  assert.deepEqual(stuck, []);
  const refused = PAIRS.filter(pair => pair.option === "joc").flatMap(pair => CATALOG_NAMES.filter(word => !added.has(`${pair.add} ${word}`)).map(word => `/${pair.add} joc:${word}`));
  assert.deepEqual(refused, [], "un joc din lista este recunoscut dupa cheie si dupa nume");
  assert.deepEqual(PAIRS.filter(pair => !WAYS_TO_NAME_A_GAME.some(word => added.has(`${pair.add} ${word}`))), [], "fiecare adaugare a fost chiar incercata");
});

test("un canal YouTube urmarit se scoate cu orice forma acceptata la adaugare", async t => {
  if (!simulation) { t.skip("MongoDB indisponibil"); return; }
  const sim = simulation;
  const run = async (path: string, canal: string): Promise<void> => {
    const command = sim.commands.find(item => item.path === path);
    assert.ok(command, path);
    await sim.run(command, (item, resolved) => item.name === "canal" ? canal : everydayValue(path, item, sim.guild, resolved));
  };
  const channelId = "UC1234567890123456789012";
  for (const canal of [channelId, `https://www.youtube.com/channel/${channelId}`]) {
    await run("youtube subscribe", canal);
    assert.equal(await savedItems("guildYoutubeState.youtubeChannels"), 1, canal);
    await run("youtube unsubscribe", canal);
    assert.equal(await savedItems("guildYoutubeState.youtubeChannels"), 0, canal);
  }
});

test.after(async () => { await simulation?.close(); });
