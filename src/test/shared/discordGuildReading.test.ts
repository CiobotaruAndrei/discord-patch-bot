import test from "node:test";
import assert from "node:assert/strict";
import { Collection } from "discord.js";

import { asyncMethodOf, callMethod, hasMethod, itemsIn, recordsInCollection } from "../../shared/objectMethods.js";
import { auditEntriesIn, botHighestRolePosition, cachedGuild, everyoneRoleId } from "../../shared/discordGuildReading.js";

class Channel {
  #sent: unknown[] = [];

  send(body: unknown): number {
    return this.#sent.push(body);
  }

  fail(): never {
    throw new Error("refuzat");
  }
}

test("metoda este chemata pe obiectul ei, chiar cand foloseste stare privata", async () => {
  const channel = new Channel();
  assert.equal(callMethod(channel, "send", "a"), 1);
  assert.equal(await asyncMethodOf(channel, "send")?.("b"), 2);
});

test("metoda lipsa nu arunca si se deosebeste de una existenta", () => {
  for (const target of [null, undefined, "text", 3, {}, { send: "nu e functie" }]) {
    assert.equal(hasMethod(target, "send"), false);
    assert.equal(callMethod(target, "send"), undefined);
    assert.equal(asyncMethodOf(target, "send"), null);
  }
});

test("o exceptie sincrona devine promisiune respinsa, deci .catch o prinde", async () => {
  const outcome = await asyncMethodOf(new Channel(), "fail")?.().catch(error => error instanceof Error ? error.message : null);
  assert.equal(outcome, "refuzat");
});

test("elementele se citesc la fel din array, Map, Collection, Set si perechi iterabile", () => {
  const item = { id: "r1" };
  const sources = [[item], new Map([["r1", item]]), new Collection([["r1", item]]), new Set([item]),
    { values: () => [item] }, { [Symbol.iterator]: () => [["r1", item]][Symbol.iterator]() }];
  for (const source of sources) assert.deepEqual(itemsIn(source), [item]);
  for (const source of [null, undefined, 5, "text", {}]) assert.deepEqual(itemsIn(source), []);
  assert.deepEqual(recordsInCollection([item, null, "x", 2]), [item]);
});

test("jurnalul de audit pastreaza doar valorile cu forma asteptata", () => {
  const entries = new Collection<string, unknown>([
    ["1", { id: "e1", executor: { id: "u1", bot: true }, target: { id: "t1" }, createdTimestamp: 50 }],
    ["2", { id: 7, executor: null, target: { id: 9 }, createdTimestamp: "azi" }],
    ["3", null]
  ]);
  assert.deepEqual(auditEntriesIn({ entries }), [
    { id: "e1", executorId: "u1", executorIsBot: true, targetId: "t1", createdTimestamp: 50 },
    { id: "7", executorId: null, executorIsBot: false, targetId: null, createdTimestamp: 0 }
  ]);
  assert.deepEqual(auditEntriesIn(null), []);
});

test("serverul se citeste din cache, iar campurile lipsa raman null", () => {
  const guild = { members: { me: { roles: { highest: { position: 8 } } } }, roles: { everyone: { id: "g1" } } };
  const client = { guilds: { cache: new Collection([["g1", guild]]) } };
  assert.equal(cachedGuild(client, "g1"), guild);
  assert.equal(cachedGuild(client, "g2"), null);
  assert.equal(cachedGuild({}, "g1"), null);
  assert.equal(botHighestRolePosition(guild), 8);
  assert.equal(everyoneRoleId(guild), "g1");
  assert.equal(botHighestRolePosition({}), null);
  assert.equal(everyoneRoleId({}), null);
});
