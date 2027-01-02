import { isPrivateIPv4, isPrivateIPv6 } from "../../infra/http/ssrfGuard.js";
import test from "node:test";
import assert from "node:assert/strict";
import attachHttpClient from "../../infra/http/client.js";
import { loggableUrl } from "../../shared/loggableUrl.js";

import { fakeDnsLookup, stubHttpClientDeps } from "../httpClientTestKit.js";
import { isBlockedIpAddress, assertSafeExternalUrl } from "../../infra/http/ssrfGuard.js";
import { entryAt, itemAt } from "../itemAt.js";
import { describeValue } from "../../shared/plainValues.js";

function createHttpClientTestContext(
  respond: (signal?: AbortSignal) => Promise<{ data: string }> = async () => ({ data: "ok" }),
  getAbortSignal: () => AbortSignal | null = () => null
) {
  const requestedUrls: string[] = [];
  const axiosClient = async (config: { url: string; signal?: AbortSignal }) => {
    requestedUrls.push(config.url);
    return respond(config.signal);
  };
  const deps = stubHttpClientDeps({
    axios: { create: () => axiosClient },
    cheerio: { load: (html: string) => ({ html }) },
    crypto: {},
    dnsLookup: fakeDnsLookup,
    logger() {},
    getAbortSignal,
    env: {
      FETCH_CONCURRENCY: 2,
      MAX_HTML_BYTES: 500_000,
      MAX_JSON_BYTES: 5_000_000,
      MAX_DEALS: 50,
      STEAM_SPECIALS_LIMIT: 30,
      EPIC_SPECIALS_LIMIT: 20,
      GOG_SPECIALS_LIMIT: 20,
      STEAM_REVIEW_BATCH_SIZE: 5,
      STEAM_REVIEW_BATCH_DELAY_MS: 500,
      INFLIGHT_PROMISE_TIMEOUT_MS: 10_000,
      CIRCUIT_BREAKER_FAIL_THRESHOLD: 5,
      CIRCUIT_BREAKER_COOLDOWN_MS: 60_000,
      CIRCUIT_BREAKER_JITTER_MS: 0,
      SCHEMA_DRIFT_THRESHOLD: 3,
      ENRICHED_DEAL_CACHE_TTL_MS: 60_000,
      ENRICHED_DEAL_CACHE_MAX_SIZE: 50,
      PROXY_URLS: "https://proxy.example/fetch?url={url}",
      isProd: false
    }
  });
  return { context: attachHttpClient.buildFrom(deps), deps, requestedUrls };
}

test("HTTP client rejects unsafe external URLs", async () => {
  const { context } = createHttpClientTestContext();

  assert.throws(() => context.assertSafeExternalUrl("file:///etc/passwd"), /http sau https/);
  assert.throws(() => context.assertSafeExternalUrl("http://127.0.0.1/admin"), /locala sau privata/);
  assert.throws(() => context.assertSafeExternalUrl("http://[::1]/admin"), /locala sau privata/);
  assert.throws(() => context.assertSafeExternalUrl("http://[fd00::1]/admin"), /locala sau privata/);
  assert.throws(() => context.assertSafeExternalUrl("http://[::ffff:127.0.0.1]/admin"), /locala sau privata/);
  assert.throws(() => context.assertSafeExternalUrl("https://user:pass@example.com/"), /credentiale/);
  await assert.rejects(() => context.httpReq("GET", "http://localhost/metrics"), /locala sau privata/);
});

test("HTTP client rejects hostnames that resolve to private IP addresses", async () => {
  const { context } = createHttpClientTestContext();

  await assert.rejects(
    () => context.httpReq("GET", "https://private.example/path"),
    /rezolva DNS catre o adresa locala sau privata/
  );
});

test("agent DNS lookup rejects rebinding to private IP addresses", async () => {
  const httpClientModule = attachHttpClient;
  const guardedLookup = httpClientModule.createSafeDnsLookup(
    (hostname, _options, cb) => {
      cb(null, hostname === "private.example" ? "10.0.0.8" : "93.184.216.34", 4);
    }
  );

  await new Promise<void>((resolve, reject) => {
    guardedLookup("private.example", {}, (err: Error | null) => {
      try {
        assert.match(String(err?.message || ""), /adresa locala sau privata/);
        resolve();
      } catch (assertErr) {
        reject(assertErr);
      }
    });
  });
});

test("proxy fallback validates and encodes target URLs", async () => {
  const { context, requestedUrls } = createHttpClientTestContext();

  await assert.rejects(() => context.fetchWithProxy("http://192.168.1.10/private"), /locala sau privata/);
  const body = await context.fetchWithProxy("https://example.com/patch notes?q=a b");

  assert.equal(body, "ok");
  assert.equal(requestedUrls.length, 1);
  assert.equal(requestedUrls[0], "https://proxy.example/fetch?url=https%3A%2F%2Fexample.com%2Fpatch%2520notes%3Fq%3Da%2520b");
});

test("proxy templates must include the target placeholder", () => {
  assert.throws(() => {
    const { deps } = createHttpClientTestContext();
    attachHttpClient.buildFrom({ ...deps, env: { ...deps.env, PROXY_URLS: "https://proxy.example/fetch" } });
  }, /placeholder-ul \{url\}/);
});

test("parseRetryAfter accepts integer seconds and rejects unitless garbage", () => {
  const { context } = createHttpClientTestContext();
  assert.equal(context.parseRetryAfter("60"), 60_000);
  assert.equal(context.parseRetryAfter(" 120 "), 120_000);
  assert.equal(context.parseRetryAfter("0"), 0, "0 seconds is RFC-valid (retry immediately)");
  assert.equal(context.parseRetryAfter("60s"), null, "unitless `s` suffix must be rejected, not silently truncated");
  assert.equal(context.parseRetryAfter("-30"), null);
  assert.equal(context.parseRetryAfter(""), null);
  assert.equal(context.parseRetryAfter(null), null);
  assert.equal(context.parseRetryAfter(undefined), null);
});

test("parseRetryAfter accepts HTTP-date format per RFC 7231", () => {
  const { context } = createHttpClientTestContext();
  const now = 1_700_000_000_000;
  const futureMs = now + 45_000;
  const future = new Date(futureMs).toUTCString();
  const past = new Date(now - 60_000).toUTCString();

  const parsed = context.parseRetryAfter(future, now);
  assert.equal(typeof parsed, "number", "future HTTP-date must yield a numeric delta");

  assert.ok(parsed !== null && parsed >= 44_000 && parsed <= 45_000,
    `expected ~45_000ms delta for future Retry-After, got ${describeValue(parsed)}`);

  assert.equal(context.parseRetryAfter(past, now), null,
    "past HTTP-date must return null (server's deadline already elapsed)");

  const nowExact = new Date(now).toUTCString();
  const exact = context.parseRetryAfter(nowExact, now);
  assert.equal(typeof exact, "number", "HTTP-date == now must yield a numeric delta");
  assert.ok(exact !== null && exact >= 0 && exact <= 1_000,
    `expected ~0ms delta for now=now Retry-After, got ${describeValue(exact)}`);

  assert.equal(context.parseRetryAfter("not a date at all", now), null);
});

test("parseRetryAfter exposed as static helper on attachHttpClient", () => {

  const httpClientModule = attachHttpClient;
  assert.equal(typeof httpClientModule.parseRetryAfter, "function");
  assert.equal(httpClientModule.parseRetryAfter("30"), 30_000);
});

test("HTTP client rejects alternative IP encodings, mapped IPv6 si trailing-dot", () => {
  const { context } = createHttpClientTestContext();
  assert.throws(() => context.assertSafeExternalUrl("http://2130706433/admin"), /locala sau privata/, "IPv4 decimal (127.0.0.1) blocat la nivel URL");
  assert.throws(() => context.assertSafeExternalUrl("http://0x7f000001/admin"), /locala sau privata/, "IPv4 hex blocat");
  assert.throws(() => context.assertSafeExternalUrl("http://017700000001/admin"), /locala sau privata/, "forma pur numerica (octal-like) blocata");
  assert.throws(() => context.assertSafeExternalUrl("http://localhost./admin"), /locala sau privata/, "hostname cu punct final normalizat");
  assert.throws(() => context.assertSafeExternalUrl("http://[::ffff:10.0.0.1]/x"), /locala sau privata/, "IPv6 mapped catre IPv4 privat blocat");
  assert.throws(() => context.assertSafeExternalUrl("http://[fe80::1]/x"), /locala sau privata/, "IPv6 link-local blocat");
});

test("HTTP client: redirect/rebinding catre IP privat e prins la nivel DNS (orice forma rezolvata privat)", async () => {
  const httpClientModule = attachHttpClient;
  const guardedLookup = httpClientModule.createSafeDnsLookup(
    (_hostname, _options, cb) => {
      cb(null, [{ address: "169.254.169.254", family: 4 }], 4);
    }
  );
  await new Promise<void>((resolve, reject) => {
    guardedLookup("metadata.evil.example", { all: true }, (err: Error | null) => {
      try { assert.match(String(err?.message || ""), /adresa locala sau privata/); resolve(); }
      catch (e) { reject(e); }
    });
  });
});

test("resolveDefaultProxies: proxy-uri implicite doar in dev sau cu opt-in explicit, niciodata in prod", () => {
  const mod = attachHttpClient;
  assert.deepEqual(mod.resolveDefaultProxies("production", true, true), [], "in prod niciodata default-uri, nici cu flag");
  assert.equal(mod.resolveDefaultProxies("development", false, false).length, 2, "dev local pastreaza default-urile");
  assert.deepEqual(mod.resolveDefaultProxies("staging", false, false), [], "staging fara flag -> fara proxy third-party (anti-leak)");
  assert.equal(mod.resolveDefaultProxies("staging", false, true).length, 2, "staging cu ALLOW_DEFAULT_PROXIES=true -> opt-in explicit");
  assert.deepEqual(mod.resolveDefaultProxies("test", false, false), [], "test fara flag -> fara default-uri");
});

test("HTTP client: assertSafeRedirect blocheaza redirect-uri catre tinte private/non-http (garda beforeRedirect)", () => {
  const mod = attachHttpClient;
  assert.throws(() => mod.assertSafeRedirect({ href: "http://127.0.0.1/admin" }), /locala sau privata/, "redirect catre loopback blocat");
  assert.throws(() => mod.assertSafeRedirect({ href: "http://169.254.169.254/latest/meta-data" }), /locala sau privata/, "redirect catre IMDS link-local blocat");
  assert.throws(() => mod.assertSafeRedirect({ href: "http://[::1]/x" }), /locala sau privata/, "redirect catre IPv6 loopback blocat");
  assert.throws(() => mod.assertSafeRedirect({ href: "file:///etc/passwd" }), /http sau https/, "redirect catre schema non-http blocat");
  assert.throws(() => mod.assertSafeRedirect({ href: "http://2130706433/x" }), /locala sau privata/, "redirect catre IPv4 decimal (127.0.0.1) blocat");
  assert.throws(() => mod.assertSafeRedirect({ href: "https://user:pass@example.com/" }), /credentiale/, "redirect cu credentiale blocat");
});

test("HTTP client: assertSafeRedirect permite redirect catre o tinta publica", () => {
  const mod = attachHttpClient;
  assert.doesNotThrow(() => mod.assertSafeRedirect({ href: "https://example.com/new-location" }));
  assert.doesNotThrow(() => mod.assertSafeRedirect({ protocol: "https:", host: "example.com" }));
});

test("un raspuns peste limita de marime nu este descarcat din nou", async () => {
  let calls = 0;
  const { context } = createHttpClientTestContext(async () => {
    calls++;
    throw new Error("maxContentLength size of 500000 exceeded");
  });
  await assert.rejects(() => context.httpReq("GET", "https://example.com/mare", {}, 2, 1), /maxContentLength/);
  assert.equal(calls, 1);
});

test("o eroare DNS temporara este reincercata, una definitiva nu", async () => {
  const attempts = { temporara: 0, definitiva: 0 };
  const { deps } = createHttpClientTestContext();
  const context = attachHttpClient.buildFrom({
    ...deps,
    dnsLookup: (hostname, _options, cb) => {
      const kind = hostname === "temporar.example" ? "temporara" : "definitiva";
      attempts[kind]++;
      if (kind === "temporara" && attempts.temporara > 1) return cb(null, [{ address: "93.184.216.34", family: 4 }]);
      return cb(Object.assign(new Error("dns"), { code: kind === "temporara" ? "EAI_AGAIN" : "ENOTFOUND" }), []);
    }
  });
  await context.httpReq("GET", "https://temporar.example/", {}, 1, 1);
  assert.equal(attempts.temporara, 2);
  await assert.rejects(context.httpReq("GET", "https://lipsa.example/", {}, 1, 1), /dns/);
  assert.equal(attempts.definitiva, 1);
});

test("garda de retea blocheaza doar blocurile rezervate, nu si vecinii lor publici", () => {
  for (const reserved of ["192.0.0.8", "192.0.2.1", "192.88.99.1", "198.51.100.7", "203.0.113.9", "192.168.1.1"]) {
    assert.equal(isPrivateIPv4(reserved), true, reserved);
  }
  for (const wordpressHost of ["192.0.78.17", "192.0.78.24", "192.0.66.2", "198.51.99.1", "203.0.112.1"]) {
    assert.equal(isPrivateIPv4(wordpressHost), false, wordpressHost);
  }
  assert.equal(isPrivateIPv6("2002:7f00:1::1"), true, "6to4 care ascunde 127.0.0.1");
  assert.equal(isPrivateIPv6("2002:0a00:1::1"), true, "6to4 care ascunde 10.0.0.1");
  assert.equal(isPrivateIPv6("2002:c000:4e11::1"), false, "6to4 peste o adresa publica");
});

test("logul unei cereri esuate ascunde cheia proxy-ului, dar pastreaza sursa ceruta", async () => {
  const { deps } = createHttpClientTestContext(async () => { throw new Error("conexiune picata"); });
  const lines: string[] = [];
  const context = attachHttpClient.buildFrom({ ...deps, logger: (_level, _context, message) => { lines.push(message); } });

  await assert.rejects(() => context.httpReq("GET", "https://proxy.example/fetch?api_key=foarte-secret&url=https%3A%2F%2Fexample.com%2Fpatch", {}, 0));

  assert.equal(lines.length, 1);
  assert.doesNotMatch(itemAt(lines, 0), /foarte-secret/);
  assert.match(itemAt(lines, 0), /example\.com%2Fpatch/);
});

test("o adresa fara parametri secreti ramane neschimbata in log", () => {
  assert.equal(loggableUrl("https://example.com/a?page=2&cc=ro"), "https://example.com/a?page=2&cc=ro");
  assert.equal(loggableUrl("nu este adresa"), "nu este adresa");
});

test("HTTP client: durata fiecarei cereri ajunge in metrica sursei, inclusiv cand cererea esueaza", async () => {
  const ok = createHttpClientTestContext();
  await ok.context.httpReq("GET", "https://store.steampowered.com/api/storesearch/?term=x");
  assert.equal(entryAt(ok.context.getHttpMetrics().sourceRequestDurations, "steam").count, 1);
  const failing = createHttpClientTestContext(async () => { throw Object.assign(new Error("respins"), { response: { status: 404 } }); });
  await assert.rejects(failing.context.httpReq("GET", "https://store.steampowered.com/x", {}, 0));
  assert.equal(entryAt(failing.context.getHttpMetrics().sourceRequestDurations, "steam").count, 1);
});

test("isPrivateIPv6 blocheaza forme necanonice, compatibile IPv4 si NAT64 si nu confunda prefixe cu ::", () => {
  assert.equal(isPrivateIPv6("0:0:0:0:0:ffff:127.0.0.1"), true);
  assert.equal(isPrivateIPv6("0000::1"), true);
  assert.equal(isPrivateIPv6("::0"), true);
  assert.equal(isPrivateIPv6("::127.0.0.1"), true);
  assert.equal(isPrivateIPv6("::7f00:1"), true);
  assert.equal(isPrivateIPv6("64:ff9b::127.0.0.1"), true);
  assert.equal(isPrivateIPv6("64:ff9b::7f00:1"), true);
  assert.equal(isPrivateIPv6("2001:0db8::1"), true);
  assert.equal(isPrivateIPv6("fe80::1%eth0"), true);
  for (const special of ["64:ff9b:1::a00:1", "100::1", "2001:0:1::1", "2001:20::1", "3fff::1", "5f00::1", "fd00::1", "fec0::1", "ff02::1"]) {
    assert.equal(isPrivateIPv6(special), true, special);
  }
  assert.equal(isPrivateIPv6("2001:4860:4860::8888"), false);
  assert.equal(isPrivateIPv6("::ffff:8.8.8.8"), false);
  assert.equal(isPrivateIPv6("2606:4700:4700::1111"), false);
  assert.equal(isBlockedIpAddress("0:0:0:0:0:ffff:10.0.0.1"), true);
  assert.throws(() => assertSafeExternalUrl("http://[::7f00:1]/"));
  assert.throws(() => assertSafeExternalUrl("http://[64:ff9b::127.0.0.1]/"));
});

test("oprirea unui ciclu opreste si cererile lui catre surse, fara reincercari", async () => {
  const cycle = new AbortController();
  const { context, requestedUrls } = createHttpClientTestContext(async signal => {
    cycle.abort();
    if (signal?.aborted) throw Object.assign(new Error("canceled"), { code: "ERR_CANCELED" });
    return { data: "ok" };
  }, () => cycle.signal);
  await assert.rejects(() => context.httpReq("GET", "https://example.com/a", {}, 2, 1), /canceled/);
  assert.equal(requestedUrls.length, 1);
});
