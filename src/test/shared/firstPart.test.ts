import test from "node:test";
import assert from "node:assert/strict";

import { firstPart } from "../../shared/firstPart.js";

test("prima parte a unui text se opreste la separator sau este tot textul", () => {
  assert.equal(firstPart("text/html; charset=utf-8", ";"), "text/html");
  assert.equal(firstPart("fara separator", ";"), "fara separator");
  assert.equal(firstPart(";gol in fata", ";"), "");
  assert.equal(firstPart("", ";"), "");
});
