import test from "node:test";
import assert from "node:assert/strict";

import { loadConfig } from "../../config/configLoader.js";
import { mergeGuildGameAliases } from "../../features/guild-config/gameAliasService.js";
import { deepFreeze } from "../../shared/deepFreeze.js";

function assertDeeplyFrozen(value: unknown, where: string): void {
  if (value === null || typeof value !== "object") return;
  assert.ok(Object.isFrozen(value), `${where} trebuie inghetat`);
  for (const [key, nested] of Object.entries(value)) assertDeeplyFrozen(nested, `${where}.${key}`);
}

test("catalogul livrat nu poate fi modificat de niciun consumator", () => {
  const { config, games, catalog } = loadConfig();
  assert.ok(games.length > 0);
  assertDeeplyFrozen(config, "config");
  assertDeeplyFrozen(games, "games");
  assertDeeplyFrozen(catalog.all(), "catalog.all()");
  assertDeeplyFrozen(catalog.keys(), "catalog.keys()");
  assert.throws(() => Reflect.apply(Array.prototype.push, games, [games[0]]), TypeError);
});

test("aliasurile unui server produc jocuri noi, fara sa atinga catalogul comun", () => {
  const games = deepFreeze([{ key: "cs2", name: "Counter-Strike 2", aliases: ["cs"] }]);
  const [merged] = mergeGuildGameAliases(games, { _id: "g1", gameAliases: { cs2: ["counter"] } });
  assert.deepEqual(merged?.aliases, ["cs", "counter"]);
  assert.deepEqual(games[0]?.aliases, ["cs"]);
});

test("deepFreeze pastreaza referinta si accepta valori simple", () => {
  const value = { list: [{ a: 1 }], nothing: null };
  assert.equal(deepFreeze(value), value);
  assertDeeplyFrozen(value, "value");
  assert.equal(deepFreeze(null), null);
});
