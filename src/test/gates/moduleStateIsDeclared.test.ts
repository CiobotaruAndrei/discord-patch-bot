import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { loadModulesUnder, parseModule } from "./sourceStructureQueries.js";
import type { ModuleQuery } from "./sourceStructureQueries.js";

const LAYERS = ["app", "domain", "features", "infra", "native", "shared", "sources"];

const PROCESS_WIDE_STATE: Readonly<Record<string, string>> = {
  "features/moderation-guard/permissionRequestRepository.ts:claimCounter": "un numar care face unice revendicarile din acelasi proces",
  "features/threat-inspection/isolatedInspection.ts:router": "procesele de inspectie sunt ale botului intreg si se opresc o singura data",
  "features/threat-inspection/isolatedInspection.ts:attachedMetrics": "metricile acelorasi procese de inspectie",
  "features/threat-inspection/isolatedInspection.ts:attachedLogger": "logul acelorasi procese de inspectie",
  "infra/redis/redisMetrics.ts:ref": "contoarele Redis sunt ale procesului",
  "native/fuzzyNativeBridge.ts:nativeModule": "un addon nativ se incarca o singura data pe proces"
};

function reassignableModuleState(query: ModuleQuery): string[] {
  return query.source.statements
    .filter(ts.isVariableStatement)
    .filter(statement => (statement.declarationList.flags & ts.NodeFlags.Const) === 0)
    .flatMap(statement => statement.declarationList.declarations.map(declaration => `${query.relativePath}:${declaration.name.getText(query.source)}`));
}

test("starea la nivel de modul e doar cea declarata aici, cu motivul ei", () => {
  const found = LAYERS.flatMap(layer => loadModulesUnder([layer])).flatMap(reassignableModuleState);
  assert.deepEqual(
    found.sort(),
    Object.keys(PROCESS_WIDE_STATE).sort(),
    "un `let` de modul e impartit de toate instantele: a doua creata o schimba pe prima; pune-l in fabrica modulului"
  );
});

test("poarta vede un `let` de modul, dar nu pe cel dintr-o functie", () => {
  const query = parseModule("proba.ts", "let context = 1;\nconst fix = 2;\nexport function create() { let own = 0; return () => { own += 1; return own; }; }\n");
  assert.deepEqual(reassignableModuleState(query), ["proba.ts:context"]);
});
