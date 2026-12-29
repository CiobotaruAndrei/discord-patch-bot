import test from "node:test";
import assert from "node:assert/strict";

import { waitFor } from "../../shared/wait.js";

test("waitFor se incheie abia dupa intervalul cerut", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let finished = false;
  const waiting = waitFor(500).then(() => { finished = true; });
  t.mock.timers.tick(499);
  await Promise.resolve();
  assert.equal(finished, false);
  t.mock.timers.tick(1);
  await waiting;
  assert.equal(finished, true);
});
