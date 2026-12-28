import test from "node:test";
import assert from "node:assert/strict";
import { createSteamLookupCache, STEAM_LOOKUP_MAX_ENTRIES, STEAM_LOOKUP_TTL_MS } from "../../sources/steam/steamLookupCache.js";

function setup() {
  let now = 0;
  let requests = 0;
  const lookup = createSteamLookupCache<string[]>({ worthKeeping: value => value.length > 0, now: () => now });
  return {
    lookup,
    advance: (ms: number) => { now += ms; },
    requests: () => requests,
    answer: (value: string[]) => async () => { requests += 1; return value; }
  };
}

test("createSteamLookupCache: aceeasi cautare simultana sau repetata face o singura cerere pana expira", async () => {
  const { lookup, advance, requests, answer } = setup();
  await Promise.all([lookup("hades", answer(["Hades"])), lookup("hades", answer(["Hades"]))]);
  await lookup("hades", answer(["Hades"]));
  assert.equal(requests(), 1);
  advance(STEAM_LOOKUP_TTL_MS);
  await lookup("hades", answer(["Hades"]));
  assert.equal(requests(), 2);
});

test("createSteamLookupCache: un raspuns gol nu se retine", async () => {
  const { lookup, requests, answer } = setup();
  assert.deepEqual(await lookup("joc nou", answer([])), []);
  assert.deepEqual(await lookup("joc nou", answer(["Joc nou"])), ["Joc nou"]);
  assert.equal(requests(), 2);
});

test("createSteamLookupCache: esecul unei cereri nu se retine si nu il strica pe cel care astepta aceeasi cautare", async () => {
  const { lookup, requests, answer } = setup();
  const failed = lookup("hades", async () => { throw new Error("oprit"); });
  const waiting = lookup("hades", answer(["Hades"]));
  await assert.rejects(failed, /oprit/);
  assert.deepEqual(await waiting, ["Hades"]);
  assert.deepEqual(await lookup("hades", answer(["altceva"])), ["Hades"]);
  assert.equal(requests(), 1);
});

test("createSteamLookupCache: cine modifica raspunsul nu il strica pe al celorlalti", async () => {
  const { lookup, answer } = setup();
  (await lookup("hades", answer(["Hades"]))).push("strain");
  assert.deepEqual(await lookup("hades", answer([])), ["Hades"]);
});

test("createSteamLookupCache: memoria este plafonata, cea mai veche intrare iese prima", async () => {
  const { lookup, requests, answer } = setup();
  for (let index = 0; index <= STEAM_LOOKUP_MAX_ENTRIES; index += 1) await lookup(`joc-${index}`, answer(["x"]));
  const before = requests();
  await lookup(`joc-${STEAM_LOOKUP_MAX_ENTRIES}`, answer(["x"]));
  assert.equal(requests(), before);
  await lookup("joc-0", answer(["x"]));
  assert.equal(requests(), before + 1);
});
