import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { fakeTimer } from "../fakeTimer.js";
import { createHousekeeping } from "../../app/scheduler/housekeeping.js";
import { errorMessage } from "../../shared/errors.js";

test("housekeeping start is idempotent", async () => {
  const handles: unknown[] = [];
  let cleared = 0;

  mock.method(globalThis, "setInterval", (handler: (...args: unknown[]) => void, timeout?: number, ...args: unknown[]) => {
    const handle = { handler, timeout, args };
    handles.push(handle);
    return fakeTimer();
  });
  mock.method(globalThis, "clearInterval", (handle?: ReturnType<typeof setInterval>) => {
    if (handle) cleared += 1;
  });

  try {
    const housekeeping = createHousekeeping({
      commands: { cleanCache() {} },
      guildConfig: { sweepExpired() {} },
      deals: { sweepEnrichedCache() {} },
      rateLimiter: { prune() {} },
      logger() {},
      env: { HOUSEKEEPING_INTERVAL_MS: 1000 },
      errorMessage: err => errorMessage(err)
    });

    housekeeping.start();
    housekeeping.start();
    assert.equal(handles.length, 1);

    await housekeeping.stop();
    assert.equal(cleared, 1);
  } finally {
    mock.restoreAll();
  }
});
