import test from "node:test";
import assert from "node:assert/strict";

import { createRateLimiter } from "../../app/health/rateLimit.js";

test("rateLimit HTTP: al 1001-lea IP este urmarit si limitat, nu eliminat imediat de prune()", () => {
  let dropped = 0;
  const limiter = createRateLimiter(
    { HTTP_RATE_LIMIT_REQ: 1, HTTP_RATE_LIMIT_WINDOW_MS: 60_000, TRUST_PROXY: false, TRUSTED_PROXY_COUNT: 0 },
    { rateLimitDropped: () => { dropped += 1; }, handlerErrored: () => undefined, uptimeMs: () => 0 }
  );
  for (let i = 0; i < 1000; i += 1) {
    assert.equal(limiter.check({ socket: { remoteAddress: `10.0.${Math.floor(i / 256)}.${i % 256}` }, headers: {} }), true);
  }
  assert.equal(limiter.size, 1000);
  const extraIp = { socket: { remoteAddress: "192.168.1.99" }, headers: {} };
  assert.equal(limiter.check(extraIp), true);
  assert.equal(limiter.check(extraIp), false);
  assert.equal(dropped, 1);
  assert.ok(limiter.size <= 1000);
});
