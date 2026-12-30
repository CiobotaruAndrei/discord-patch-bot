import test from "node:test";
import assert from "node:assert/strict";

import { dateNow, systemTime, timeNow } from "../../shared/clock.js";

test("ceasul comun merge dupa ora calculatorului", () => {
  const before = Date.now();
  const read = timeNow();
  assert.ok(read >= before && read <= Date.now());
  assert.ok(Math.abs(dateNow().getTime() - read) < 1_000);
});

test("ceasul mutat se vede si in functiile care l-au primit inainte", t => {
  const held = timeNow;
  let at = 1_000;
  t.mock.method(systemTime, "read", () => at);
  assert.equal(held(), 1_000);
  at += 24 * 3_600_000;
  assert.equal(held(), at);
  assert.equal(dateNow().getTime(), at);
});
