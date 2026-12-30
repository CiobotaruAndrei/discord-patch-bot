import test from "node:test";
import assert from "node:assert/strict";
import { calls, imports, loadModulesUnder } from "./sourceStructureQueries.js";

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
