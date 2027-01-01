import test from "node:test";
import assert from "node:assert/strict";

import { entryAt, firstThree, firstTwo, itemAt } from "../itemAt.js";

test("un element existent este intors, chiar daca este null, zero sau gol", () => {
  assert.equal(itemAt([0, 1], 0), 0);
  assert.deepEqual([itemAt([null], 0), itemAt([undefined], 0)], [null, undefined]);
  assert.equal(entryAt({ nume: "" }, "nume"), "");
  assert.deepEqual([firstTwo(["a", "b", "c"]), firstThree([1, 2, 3])], [["a", "b"], [1, 2, 3]]);
});

test("un element lipsa pica spunand ce exista", () => {
  assert.throws(() => itemAt(["a"], 1), /Lista are 1 elemente.*pozitia 1/);
  assert.throws(() => itemAt(["a"], -1), /pozitia -1/);
  assert.throws(() => firstTwo(["a"]), /pozitia 1/);
  assert.throws(() => entryAt({ cs2: 1 }, "dota"), /Lipseste "dota"; exista doar: cs2/);
  assert.throws(() => entryAt({}, "constructor"), /exista doar: nimic/, "numele mostenite nu trec drept campuri");
});
