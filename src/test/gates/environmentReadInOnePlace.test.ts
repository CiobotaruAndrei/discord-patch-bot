import test from "node:test";
import assert from "node:assert/strict";

import { loadModulesUnder, parseModule } from "./sourceStructureQueries.js";
import type { ModuleQuery } from "./sourceStructureQueries.js";

const LAYERS = ["app", "config", "domain", "features", "infra", "native", "shared", "sources"];

const ENVIRONMENT_READERS: Readonly<Record<string, string>> = {
  "native/fuzzyNativeBridge.ts": "addon-ul se poate incarca inainte de verificarea configuratiei",
  "shared/env.ts": "verifica si citeste configuratia pentru tot botul",
  "shared/language/operatorText.ts": "limba logurilor e necesara chiar in mesajele despre o configuratie gresita",
  "shared/logging.ts": "logul porneste inaintea configuratiei, iar cititorul de numere verifica limitele"
};

function readsEnvironment(module: ModuleQuery): boolean {
  return /\bprocess\s*(?:\.\s*env\b|\[)|\benv\b[^;=]*\}\s*=\s*process\b/.test(module.source.text);
}

test("mediul este citit numai in fisierele declarate aici, cu motivul lor", () => {
  const readers = LAYERS.flatMap(layer => loadModulesUnder([layer])).filter(readsEnvironment).map(module => module.relativePath);
  assert.deepEqual(readers.sort(), Object.keys(ENVIRONMENT_READERS).sort(), "primeste valoarea din env, nu o citi direct: altfel scapa de verificarea de la pornire");
});

test("gate-ul recunoaste fiecare fel de a citi mediul", () => {
  for (const text of ["const a = process.env.PORT;", 'const a = process["env"].PORT;', "const { env } = process;"]) {
    assert.equal(readsEnvironment(parseModule("proba.ts", text)), true, text);
  }
  assert.equal(readsEnvironment(parseModule("proba.ts", "const a = deps.env.PORT;")), false);
});
