import test from "node:test";
import assert from "node:assert/strict";

import { handledCommandError, handledCommandErrorOf } from "../../features/command-security/admin-access/commandOutcome.js";

test("handledCommandError produce un marker recunoscut de handledCommandErrorOf (R[P2] audit)", () => {
  const marker = handledCommandError("mongo down");
  assert.deepEqual(handledCommandErrorOf(marker), marker);
  assert.equal(marker.reason, "mongo down");
});

test("handledCommandErrorOf respinge valori normale (undefined, mesaje, obiecte oarecare)", () => {
  assert.equal(handledCommandErrorOf(undefined), null);
  assert.equal(handledCommandErrorOf(null), null);
  assert.equal(handledCommandErrorOf("Access granted."), null);
  assert.equal(handledCommandErrorOf({ content: "ok" }), null);
  assert.equal(handledCommandErrorOf({ handledCommandError: false }), null);
});
