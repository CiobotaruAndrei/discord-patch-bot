import test from "node:test";
import assert from "node:assert/strict";

import { isTemporaryDiscordError, unlessTemporary } from "../../shared/errors.js";

const failure = ({ name = "Error", ...fields }: { status?: number; name?: string; code?: string | number; cause?: Error }): Error => {
  const error = new Error("eroare");
  error.name = name;
  return Object.assign(error, fields);
};

test("doar caderile, limitarile si retelele intrerupte sunt erori trecatoare", () => {
  for (const passing of [{ status: 503 }, { status: 429 }, { name: "AbortError" }, { code: "ECONNRESET" }, { cause: failure({ code: "UND_ERR_SOCKET" }) }]) {
    assert.equal(isTemporaryDiscordError(failure(passing)), true, JSON.stringify(passing));
  }
  for (const final of [{ status: 403, code: 50013 }, { status: 404, code: 10003 }, {}]) assert.equal(isTemporaryDiscordError(failure(final)), false, JSON.stringify(final));
  assert.equal(isTemporaryDiscordError("text"), false);
});

test("o eroare trecatoare ajunge la cine poate reincerca, un refuz devine raspunsul stabilit", () => {
  const outage = failure({ status: 500 });
  assert.throws(() => unlessTemporary(false)(outage), error => error === outage);
  assert.equal(unlessTemporary(false)(failure({ status: 403 })), false);
});
