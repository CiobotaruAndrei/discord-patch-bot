import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { loadModulesUnder, parseModule, type ModuleQuery } from "./sourceStructureQueries.js";

const SOURCES = ["app", "config", "domain", "features", "infra", "native", "scripts", "shared", "sources", "test"];

function directivesWithoutEffect({ relativePath, source }: ModuleQuery): string[] {
  const firstCode = source.statements.findIndex(statement => !(ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression)));
  return source.statements
    .slice(Math.max(firstCode, 0))
    .filter(statement => ts.isExpressionStatement(statement) && ts.isStringLiteral(statement.expression))
    .map(statement => `${relativePath}: ${statement.getText(source)}`);
}

test("o directiva scrisa dupa importuri nu are niciun efect si nu ramane in cod", () => {
  assert.deepEqual(SOURCES.flatMap(layer => loadModulesUnder([layer])).flatMap(directivesWithoutEffect), []);
});

test("garda deosebeste directiva de la inceput de cea pusa sub importuri", () => {
  const found = (text: string): string[] => directivesWithoutEffect(parseModule("proba.ts", text));
  assert.deepEqual(found('"use strict";\nimport a from "a";\n'), []);
  assert.deepEqual(found('import a from "a";\n"use strict";\n'), ['proba.ts: "use strict";']);
});
