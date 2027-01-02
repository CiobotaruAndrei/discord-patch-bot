import test from "node:test";
import assert from "node:assert/strict";

import { idIfKnown, requiredId, sameKnownId } from "../../shared/knownIds.js";

test("un id cunoscut ajunge text curat, iar unul lipsa ramane lipsa", () => {
  assert.deepEqual([idIfKnown(" 730 "), idIfKnown(730), idIfKnown(0)], ["730", "730", "0"]);
  assert.deepEqual([undefined, null, "", "  ", {}].map(idIfKnown), [undefined, undefined, undefined, undefined, undefined]);
});

test("un id obligatoriu care lipseste opreste operatia si spune care este", () => {
  assert.equal(requiredId("730", "game.appId"), "730");
  for (const missing of [undefined, null, "", " "]) assert.throws(() => requiredId(missing, "game.appId"), /Lipseste id-ul game\.appId/);
});

test("doua id-uri necunoscute nu sunt acelasi id", () => {
  for (const unknown of [null, undefined, ""]) {
    for (const other of [null, undefined, "", "42"]) assert.equal(sameKnownId(unknown, other), false);
  }
  assert.equal(sameKnownId("42", "42"), true);
  assert.equal(sameKnownId("42", "43"), false);
});
