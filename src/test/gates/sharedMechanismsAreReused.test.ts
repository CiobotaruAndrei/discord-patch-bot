import test from "node:test";
import assert from "node:assert/strict";
import { allStringLiterals, calls, imports, loadModulesUnder } from "./sourceStructureQueries.js";

const FOLDERS = ["app", "config", "domain", "features", "infra", "native", "scripts", "shared", "sources"];
const ADDON_LOADERS = new Set(["native/nativeCalls.ts", "scripts/cpuBenchmark.ts"]);
const modules = FOLDERS.flatMap(folder => loadModulesUnder([folder]));

test("codul Rust se cheama prin native/nativeCalls.ts, nu direct din addon", () => {
  const direct = modules
    .filter(module => imports(module).some(entry => entry.module.endsWith("/nativeAddon.js") && entry.named.includes("loadNativeAddon")))
    .map(module => module.relativePath);
  assert.deepEqual(direct.filter(file => !ADDON_LOADERS.has(file)), [], "callNative numara esecurile si trece pe varianta TypeScript");
});

test("o memorie cu limita foloseste shared/expiringMemory.ts, nu isi sterge singura intrarea cea mai veche", () => {
  const handmade = modules.filter(module => calls(module).some(call => /\.keys\(\)\.next$/.test(call.callee))).map(module => module.relativePath);
  assert.deepEqual(handmade, []);
});

test("ora Discord si pagina unui joc Steam se scriu intr-un singur loc", () => {
  const owners: ReadonlyArray<readonly [string, string]> = [["<t:", "shared/discordMoment.ts"], ["https://store.steampowered.com/app/", "sources/steam/steamStoreLinks.ts"]];
  for (const [text, owner] of owners) {
    const elsewhere = modules
      .filter(module => module.relativePath !== owner && !module.relativePath.startsWith("scripts/"))
      .filter(module => allStringLiterals(module).some(literal => literal.includes(text)))
      .map(module => module.relativePath);
    assert.deepEqual(elsewhere, [], `${text} se construieste in ${owner}`);
  }
});

test("stratul Mongo nu trimite mesaje: webhook-urile si canalele Discord nu se cheama din infra/mongo", () => {
  const senders = loadModulesUnder(["infra", "mongo"])
    .filter(module => imports(module).some(entry => ["axios", "discord.js"].includes(entry.module)) || calls(module).some(call => call.callee !== "schema.post" && /(^|\.)(send|post)$/.test(call.callee)))
    .map(module => module.relativePath);
  assert.deepEqual(senders, []);
});
