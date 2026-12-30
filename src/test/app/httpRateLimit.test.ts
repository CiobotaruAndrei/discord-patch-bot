import test from "node:test";
import assert from "node:assert/strict";

import { createRateLimiter } from "../../app/health/rateLimit.js";
import { createMetrics } from "../../app/health/metrics.js";
import { createMetricRecorders } from "../../app/health/metricRecorders.js";
import { firstHeaderValue } from "../../app/health/rateLimit.js";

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

function makeReq(opts: { xff?: string | string[]; remote?: string }) {
  return {
    headers: opts.xff !== undefined ? { "x-forwarded-for": opts.xff } : {},
    socket: { remoteAddress: opts.remote }
  };
}

function makeRateLimiter(trustProxy: boolean, trustedProxyCount = 1) {
  const env = { HTTP_RATE_LIMIT_REQ: 5, HTTP_RATE_LIMIT_WINDOW_MS: 60_000, TRUST_PROXY: trustProxy, TRUSTED_PROXY_COUNT: trustedProxyCount };
  const metrics = createMetrics();
  return { rl: createRateLimiter(env, createMetricRecorders(metrics).httpServer), metrics };
}

test("rateLimit: 1 proxy trusted -> ia hop-ul adaugat de proxy (rightmost), spoof-ul leftmost e ignorat", () => {
  const { rl } = makeRateLimiter(true, 1);
  for (let i = 0; i < 5; i++) {
    assert.equal(rl.check(makeReq({ xff: `spoof${i}, 9.9.9.9` })), true, `req ${i}`);
  }
  assert.equal(rl.check(makeReq({ xff: "spoofX, 9.9.9.9" })), false,
    "acelasi client real (adaugat de proxy = segments[length-1]) e limitat; spoof-ul leftmost nu creeaza bucket-uri noi");
});

test("rateLimit: single-proxy [client] count=1 -> client (cazul comun, fara spoof)", () => {
  const { rl } = makeRateLimiter(true, 1);
  for (let i = 0; i < 5; i++) assert.equal(rl.check(makeReq({ xff: "client-1.2.3.4" })), true, `req ${i}`);
  assert.equal(rl.check(makeReq({ xff: "client-1.2.3.4" })), false,
    "[client] count=1 -> segments[length-1]=client; al 6-lea request al aceluiasi client e limitat");
  assert.equal(rl.check(makeReq({ xff: "alt-client-5.6.7.8" })), true,
    "un client diferit (single entry) primeste bucket separat");
});

test("rateLimit: mai multe proxy-uri trusted -> extrage clientul real, nu proxy-ul cel mai apropiat", () => {
  const { rl } = makeRateLimiter(true, 2);

  assert.equal(rl.check(makeReq({ xff: "clientA, proxy1" })), true, "clientA distinct");
  assert.equal(rl.check(makeReq({ xff: "clientB, proxy1" })), true, "clientB distinct, NU grupat sub proxy1");
  for (let i = 0; i < 4; i++) {
    assert.equal(rl.check(makeReq({ xff: "clientA, proxy1" })), true, `clientA req ${i}`);
  }
  assert.equal(rl.check(makeReq({ xff: "clientA, proxy1" })), false,
    "al 6-lea request al clientA (segments[length-2]) e limitat — clientii din spatele aceluiasi proxy NU mai sunt grupati");
});

test("rateLimit: spoof leftmost cu mai multe proxy-uri ramane ignorat", () => {
  const { rl } = makeRateLimiter(true, 2);
  for (let i = 0; i < 5; i++) {
    assert.equal(rl.check(makeReq({ xff: `spoof${i}, realclient, proxy1` })), true, `req ${i}`);
  }
  assert.equal(rl.check(makeReq({ xff: "spoofZ, realclient, proxy1" })), false,
    "realclient (segments[length-2]) e cel limitat; spoof-ul leftmost variabil nu creeaza bucket-uri noi");
});

test("rateLimit: chain XFF mai scurt decat TRUSTED_PROXY_COUNT -> cade pe socket (anti-truncare)", () => {
  const { rl } = makeRateLimiter(true, 2);
  for (let i = 0; i < 5; i++) assert.equal(rl.check(makeReq({ xff: "doarunul", remote: "1.1.1.1" })), true);
  assert.equal(rl.check(makeReq({ xff: "doarunul", remote: "1.1.1.1" })), false,
    "XFF prea scurt -> folosim socket-ul (nu un hop ne-fiabil)");
});

test("rateLimit: XFF gol/whitespace cade pe socket, nu pe bucket 'unknown' partajat", () => {
  const { rl } = makeRateLimiter(true, 1);

  for (let i = 0; i < 5; i++) assert.equal(rl.check(makeReq({ xff: "   ", remote: "1.1.1.1" })), true);

  assert.equal(rl.check(makeReq({ xff: "   ", remote: "1.1.1.1" })), false);

  assert.equal(rl.check(makeReq({ xff: ",,", remote: "2.2.2.2" })), true,
    "IP socket diferit cu XFF gol NU trebuie sa imparta bucket cu 1.1.1.1");
});

test("rateLimit: fara trustProxy, ignora XFF si foloseste socket", () => {
  const { rl } = makeRateLimiter(false);

  for (let i = 0; i < 5; i++) assert.equal(rl.check(makeReq({ xff: `evil${i}`, remote: "3.3.3.3" })), true);
  assert.equal(rl.check(makeReq({ xff: "evilX", remote: "3.3.3.3" })), false);
});

test("firstHeaderValue: array → primul element, string → ca atare, undefined → null", () => {
  assert.equal(firstHeaderValue(["a", "b"]), "a");
  assert.equal(firstHeaderValue("x"), "x");
  assert.equal(firstHeaderValue(undefined), null);
  assert.equal(firstHeaderValue([]), null);
});
