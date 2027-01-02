import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { eachNode, loadModulesUnder, parseModule, type ModuleQuery } from "./sourceStructureQueries.js";

const FOLDERS = ["app", "config", "domain", "features", "infra", "native", "scripts", "shared", "sources", "test"];

function looseSignatures(query: ModuleQuery): string[] {
  const found: string[] = [];
  eachNode(query, node => {
    if (ts.isMethodSignature(node)) found.push(`${query.relativePath}: ${node.getText().replace(/\s+/g, " ").slice(0, 120)}`);
  });
  return found;
}

test("contractele isi declara functiile ca proprietati, ca parametrii sa fie comparati strict", () => {
  const loose = FOLDERS.flatMap(folder => loadModulesUnder([folder], relativePath => !relativePath.endsWith(".d.ts"))).flatMap(looseSignatures);
  assert.deepEqual(loose, [], "scrie `nume: (parametri) => raspuns`; forma `nume(parametri): raspuns` accepta si functii care cer altceva decat primesc");
});

test("verificarea vede metodele din interfete si din tipuri, dar nu si proprietatile", () => {
  for (const source of [
    "interface Store { save(id: string): void }",
    "type Store = { save?(id: string): void };",
    "function run(store: { save(id: string): void }) { return store; }"
  ]) assert.equal(looseSignatures(parseModule("proba.ts", source)).length, 1, source);
  for (const source of [
    "interface Store { save: (id: string) => void }",
    "interface Store { on: { (event: \"a\"): void; (event: \"b\", times: number): void } }",
    "class Store { save(id: string) { return id; } }"
  ]) assert.deepEqual(looseSignatures(parseModule("proba.ts", source)), [], source);
});
