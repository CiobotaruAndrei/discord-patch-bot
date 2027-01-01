import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import axios from "axios";
import { Readable } from "node:stream";

import { readLeadingBytes } from "../../infra/http/leadingBytes.js";
import attachHttpClient from "../../infra/http/client.js";
import { fakeDnsLookup, stubHttpClientDeps } from "../httpClientTestKit.js";
import { requiredText } from "../requiredValues.js";

test("readLeadingBytes se opreste la limita si inchide conexiunea", async () => {
  const body = Readable.from((function* () { for (;;) yield Buffer.alloc(1000, 1); })());
  const bytes = await readLeadingBytes(body, 2500, 1000);
  assert.equal(bytes.length, 2500);
  assert.equal(body.destroyed, true);
});

test("readLeadingBytes intoarce tot raspunsul cand e sub limita si respinge un raspuns blocat sau intrerupt", async () => {
  assert.equal((await readLeadingBytes(Readable.from([Buffer.from("ab"), Buffer.from("c")]), 100, 1000)).toString(), "abc");
  const stalled = new Readable({ read() { return; } });
  await assert.rejects(() => readLeadingBytes(stalled, 100, 20), /a depasit 20ms/);
  assert.equal(stalled.destroyed, true);
  const cut = new Readable({ read() { return; } });
  const reading = readLeadingBytes(cut, 100, 1000);
  cut.destroy();
  await assert.rejects(() => reading, /inainte de finalul/);
  await assert.rejects(() => readLeadingBytes("text", 100, 1000), /pe bucati/);
});

test("clientul HTTP pastreaza primii octeti cand serverul ignora Range si inchide raspunsurile de eroare", async t => {
  const closed: string[] = [];
  const server = http.createServer((req, res) => {
    res.on("close", () => closed.push(requiredText(req.url)));
    res.writeHead(req.url === "/lipsa" ? 404 : 200, { "Content-Type": "text/html" });
    res.write(Buffer.alloc(300_000, 0x61));
  });
  await new Promise<void>(resolve => { server.listen(0, "127.0.0.1", resolve); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address !== null && typeof address === "object");
  const { port } = address;
  const local = axios.create({ baseURL: `http://127.0.0.1:${port}` });
  const client = attachHttpClient.buildFrom(stubHttpClientDeps({
    axios: { create: () => (config: { url: string }) => local({ ...config, url: new URL(config.url).pathname }) },
    cheerio: {},
    crypto: {},
    dnsLookup: fakeDnsLookup,
    logger() {},
    env: { FETCH_CONCURRENCY: 2, MAX_HTML_BYTES: 1000, MAX_JSON_BYTES: 1000, INFLIGHT_PROMISE_TIMEOUT_MS: 1000 }
  }));

  const response = await client.httpReq("GET", "https://example.com/pagina", { leadingBytesOnly: 200_000 }, 0);
  assert.equal(response.status, 200);
  assert.equal(response.data.length, 200_000);
  await assert.rejects(() => client.httpReq("GET", "https://example.com/lipsa", { leadingBytesOnly: 200_000 }, 0), /404/);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(closed, ["/pagina", "/lipsa"]);
});
