import test from "node:test";
import assert from "node:assert/strict";

import { inspectContent } from "./inProcessInspection.js";
import { loadNativeAddon, isNativeAddonAvailable } from "../../native/nativeAddon.js";
import { brandImitations, PROTECTED_BRANDS } from "../../features/threat-inspection/linkIdentityPolicy.js";
import { createThreatInspectionService } from "../../features/threat-inspection/threatInspectionService.js";

const engineReady = isNativeAddonAvailable() && typeof loadNativeAddon()?.analyzeUrlHost === "function";
const htmlPage = async () => ({ status: 200, headers: { "content-type": "text/html", "content-length": "2" }, data: Buffer.from("ok") });

const IMITATIONS: ReadonlyArray<readonly [string, RegExp]> = [
  ["https://login.discord.example.com/verify", /Discord apare intr-un subdomeniu.*example\.com/],
  ["https://discord.com.evil.xyz/gift", /contine discord\.com.*evil\.xyz/],
  ["https://steamcommunity.com.trade-offer.ru/id/1", /contine steamcommunity\.com/],
  ["https://disсord.com/nitro", /identic cu Discord/],
  ["https://stearncommunity.com/tradeoffer", /identic cu Steam/],
  ["https://discord-nitro.xyz", /nitro/],
  ["https://epicgames-login.com", /Epic Games.*login/],
  ["https://steamcomunity.com/tradeoffer/new", /seamana cu steamcommunity \(Steam\), dar este scris gresit/],
  ["https://discrod.gg/nitro", /seamana cu discord/],
  ["https://epicgmaes.com/free", /seamana cu epicgames/],
  ["https://robloxx.com", /seamana cu roblox/]
];

const LEGITIMATE = [
  "https://discord.js.org/docs", "https://discord.example.com", "https://steamdb.info/app/730", "https://steam.fandom.com/wiki",
  "https://discord.github.io/repo", "https://steamunlocked.net", "https://news.mainstream.com", "https://discord-bots.example.com",
  "https://discard.com", "https://discourse.org", "https://epicgardens.com", "https://stream.com", "https://discords.com",
  "https://example.com/?next=https://discord.com", "https://github.com/discord/discord-api-docs"
];

test("un link care imita un brand este recunoscut, cu motivul in clar", { skip: !engineReady }, () => {
  for (const [url, reason] of IMITATIONS) assert.match(brandImitations([url]).join(" | "), reason, url);
});

test("domeniile oficiale si site-urile comunitatii nu sunt semnalate", { skip: !engineReady }, () => {
  const official = PROTECTED_BRANDS.flatMap(brand => brand.domains.flatMap(domain => [`https://${domain}`, `https://cdn.${domain}`]));
  for (const url of [...official, ...LEGITIMATE]) assert.deepEqual(brandImitations([url]), [], url);
});

test("un text care nu este adresa valida nu opreste verificarea celorlalte linkuri", { skip: !engineReady }, () => {
  assert.equal(brandImitations(["https://", "https://discord-nitro.xyz", "https://discord-nitro.xyz/alt"]).length, 1, "acelasi domeniu apare o data");
});

test("mesajul cu un link care imita un brand cere verificare, fara sa fie declarat confirmat", async () => {
  const inspector = createThreatInspectionService({ inspectContent, httpReq: htmlPage });

  const suspect = await inspector.inspectMessage("nitro gratis https://discord.com.evil.xyz/gift", []);
  assert.equal(suspect.verdict, "uncertain");
  assert.equal(suspect.source, "link");
  assert.match(suspect.reason, /link suspect de imitare: adresa contine discord\.com/);

  const clean = await inspector.inspectMessage("documentatia: https://discord.com/developers", []);
  assert.equal(clean.verdict, "safe");
});

test("linkurile peste plafonul de resurse sunt verificate si ele dupa nume", { skip: !engineReady }, async () => {
  const inspector = createThreatInspectionService({ inspectContent, httpReq: htmlPage, maxResources: 1 });
  const result = await inspector.inspectMessage("https://example.com https://discord-nitro.xyz", []);
  assert.match(result.reason, /imitare/);
});

test("un mesaj plin de linkuri suspecte produce un motiv scurt, care incape in alerta", { skip: !engineReady }, async () => {
  const inspector = createThreatInspectionService({ inspectContent, httpReq: htmlPage });
  const links = Array.from({ length: 40 }, (_value, index) => `https://discord-nitro${index}.xyz https://discord.com.evil${index}.xyz`);
  const result = await inspector.inspectMessage(links.join(" "), []);
  assert.match(result.reason, /inca 37 asemenea linkuri/);
  assert.ok(result.reason.length < 600, String(result.reason.length));
});

test("un motor extern poate confirma mai departe un link care doar parea suspect", { skip: !engineReady }, async () => {
  const inspector = createThreatInspectionService({ inspectContent, httpReq: htmlPage, reputationScan: async () => "phishing" });
  const result = await inspector.inspectMessage("https://discord-nitro.xyz", []);
  assert.equal(result.verdict, "confirmed");
  assert.match(result.reason, /imitare/);
});
