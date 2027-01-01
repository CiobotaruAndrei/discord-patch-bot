import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { createReputationEngine, resolveReputationEngineStatus } from "../../features/threat-inspection/reputationEngine.js";
import { valueAt } from "../recordedValuePath.js";
import { itemAt } from "../itemAt.js";

function configuredEngine(deps: Parameters<typeof createReputationEngine>[0]) {
  const engine = createReputationEngine(deps);
  assert.ok(engine, "motorul cu URL configurat trebuie sa existe");
  return engine;
}

const SCAN_BYTES = Buffer.from([0x4d, 0x5a, 0x90, 0x00]);
const SCAN_SHA256 = createHash("sha256").update(SCAN_BYTES).digest("hex");
const SCAN_INPUT = { url: "https://cdn.example.test/file", mime: "application/octet-stream", buffer: SCAN_BYTES, kind: "executable" as const, complete: true, totalLength: SCAN_BYTES.length };

test("motor neconfigurat (fara URL) => null si status not-configured (audit, #21)", () => {
  assert.equal(createReputationEngine({ logger: () => undefined, onDetails: () => undefined, onFailure: () => undefined, env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000 }, httpReq: async () => ({ data: "malware" }) }), null);
  const status = resolveReputationEngineStatus({});
  assert.equal(status.configured, false);
  assert.match(status.reason, /neconfigurat/);
});

test("validare la boot: URL non-https si token prea scurt sunt respinse (audit, #21)", () => {
  assert.equal(resolveReputationEngineStatus({ THREAT_REPUTATION_URL: "http://insecure.example/scan" }).configured, false, "http:// e respins");
  assert.equal(resolveReputationEngineStatus({ THREAT_REPUTATION_URL: "not a url" }).configured, false);
  assert.equal(resolveReputationEngineStatus({ THREAT_REPUTATION_URL: "https://ok.example/scan", THREAT_REPUTATION_TOKEN: "short" }).configured, false, "token < 8 caractere respins");
  assert.equal(resolveReputationEngineStatus({ THREAT_REPUTATION_URL: "https://ok.example/scan", THREAT_REPUTATION_TOKEN: "long-enough-token" }).configured, true);
  assert.equal(resolveReputationEngineStatus({ THREAT_REPUTATION_URL: "https://ok.example/scan" }).configured, true, "URL https fara token e valid");
});

test("motor configurat cheama endpoint-ul cu token si intoarce verdictul normalizat (audit, #21)", async () => {
  const calls: Array<{ method: string; url: string; options?: Record<string, unknown> | undefined }> = [];
  const engine = createReputationEngine({
    logger: () => undefined,
    onDetails: () => undefined,
    onFailure: () => undefined,
    env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000, THREAT_REPUTATION_URL: "https://rep.example/scan", THREAT_REPUTATION_TOKEN: "long-enough-token" },
    httpReq: async (method, url, options) => {
      calls.push({ method, url, options });
      return { data: { verdict: "malware", contentSha256: SCAN_SHA256 }, status: 200 };
    }
  });
  assert.ok(engine);

  const verdict = await engine(SCAN_INPUT);

  assert.equal(verdict, "malware");
  assert.equal(itemAt(calls, 0).method, "POST");
  assert.equal(itemAt(calls, 0).url, "https://rep.example/scan");
  assert.equal(valueAt(itemAt(calls, 0).options, "headers", "Authorization"), "Bearer long-enough-token", "tokenul e trimis ca Bearer, nu logat");
  assert.deepEqual(itemAt(calls, 0).options?.data, {
    url: SCAN_INPUT.url,
    mime: SCAN_INPUT.mime,
    kind: SCAN_INPUT.kind,
    contentBase64: SCAN_BYTES.toString("base64"),
    contentLength: SCAN_BYTES.length,
    contentSha256: SCAN_SHA256,
    complete: true,
    totalLength: SCAN_BYTES.length
  });
});

test("verdict/clean/unknown si HTTP 4xx/eroare degradeaza la unknown, nu la malware (audit, #21)", async () => {
  const engineClean = configuredEngine({ logger: () => undefined, onDetails: () => undefined, onFailure: () => undefined, env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000, THREAT_REPUTATION_URL: "https://rep.example/scan" }, httpReq: async () => ({ data: { verdict: "clean", contentSha256: SCAN_SHA256 }, status: 200 }) });
  assert.equal(await engineClean(SCAN_INPUT), "clean");

  const engineWeird = configuredEngine({ logger: () => undefined, onDetails: () => undefined, onFailure: () => undefined, env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000, THREAT_REPUTATION_URL: "https://rep.example/scan" }, httpReq: async () => ({ data: { verdict: "???", contentSha256: SCAN_SHA256 }, status: 200 }) });
  assert.equal(await engineWeird(SCAN_INPUT), "unknown", "un verdict necunoscut => unknown, nu malware");

  const engine4xx = configuredEngine({ logger: () => undefined, onDetails: () => undefined, onFailure: () => undefined, env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000, THREAT_REPUTATION_URL: "https://rep.example/scan" }, httpReq: async () => ({ data: { verdict: "malware", contentSha256: SCAN_SHA256 }, status: 403 }) });
  assert.equal(await engine4xx(SCAN_INPUT), "unknown", "un raspuns 4xx nu produce malware fals");

  const engineThrows = configuredEngine({ logger: () => undefined, onDetails: () => undefined, onFailure: () => undefined, env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000, THREAT_REPUTATION_URL: "https://rep.example/scan" }, httpReq: async () => { throw new Error("down"); } });
  assert.equal(await engineThrows(SCAN_INPUT), "unknown", "un motor cazut => unknown, nu malware");
});

test("esecurile motorului sunt raportate prin onFailure cu motivul precis (monitorizare, PDF regen #4)", async () => {
  const reasons: string[] = [];
  const engine4xx = configuredEngine({
    logger: () => undefined,
    onDetails: () => undefined,
    env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000, THREAT_REPUTATION_URL: "https://rep.example/scan" },
    httpReq: async () => ({ data: { verdict: "malware", contentSha256: SCAN_SHA256 }, status: 500 }),
    onFailure: reason => { reasons.push(reason); }
  });
  await engine4xx(SCAN_INPUT);
  assert.deepEqual(reasons, ["http-status"], "un raspuns >= 400 se raporteaza ca http-status");

  const engineThrows = configuredEngine({
    logger: () => undefined,
    onDetails: () => undefined,
    env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000, THREAT_REPUTATION_URL: "https://rep.example/scan" },
    httpReq: async () => { throw new Error("down"); },
    onFailure: reason => { reasons.push(reason); }
  });
  await engineThrows(SCAN_INPUT);
  assert.deepEqual(reasons, ["http-status", "transport"], "o exceptie de retea se raporteaza ca transport");

  const engineOk = configuredEngine({
    logger: () => undefined,
    onDetails: () => undefined,
    env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000, THREAT_REPUTATION_URL: "https://rep.example/scan" },
    httpReq: async () => ({ data: { verdict: "clean", contentSha256: SCAN_SHA256 }, status: 200 }),
    onFailure: reason => { reasons.push(reason); }
  });
  await engineOk(SCAN_INPUT);
  assert.deepEqual(reasons, ["http-status", "transport"], "un raspuns reusit nu raporteaza esec, chiar daca verdictul e doar clean");
});

test("verdictul extern fara bytes locali sau cu hash diferit nu poate confirma continutul (audit conformitate, #24)", async () => {
  const mismatch = configuredEngine({
    logger: () => undefined,
    onDetails: () => undefined,
    onFailure: () => undefined,
    env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000, THREAT_REPUTATION_URL: "https://rep.example/scan" },
    httpReq: async () => ({ data: { verdict: "malware", contentSha256: "0".repeat(64) }, status: 200 })
  });
  assert.equal(await mismatch(SCAN_INPUT), "unknown");

  const unbound = configuredEngine({
    logger: () => undefined,
    onDetails: () => undefined,
    onFailure: () => undefined,
    env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000, THREAT_REPUTATION_URL: "https://rep.example/scan" },
    httpReq: async () => ({ data: { verdict: "malware", contentSha256: SCAN_SHA256 }, status: 200 })
  });
  assert.equal(await unbound({ ...SCAN_INPUT, buffer: null }), "unknown");
});

test("motorul extern accepta categoriile confirmate numai cu hash-ul exact", async () => {
  const payload = Buffer.from("pagina-falsa");
  const expectedHash = createHash("sha256").update(payload).digest("hex");
  const scan = createReputationEngine({
    logger: () => undefined,
    onDetails: () => undefined,
    onFailure: () => undefined,
    env: { THREAT_REPUTATION_TIMEOUT_MS: 8_000, THREAT_REPUTATION_URL: "https://scanner.example.test" },
    httpReq: async () => ({ status: 200, data: { verdict: "phishing", contentSha256: expectedHash } })
  });
  assert.ok(scan);
  assert.equal(await scan({ mime: "text/html", buffer: payload, kind: "other", complete: true, totalLength: payload.length }), "phishing");
});
