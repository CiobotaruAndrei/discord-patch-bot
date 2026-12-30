import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { loadModulesUnder, parseModule } from "./sourceStructureQueries.js";

const OWNER = "shared/clock.ts";
const DELIVERED_MIGRATION = /^infra\/mongo\/migrations\/m\d+_/;
const FOLDERS = ["app", "config", "domain", "features", "infra", "native", "shared", "sources"];

function readsTime(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node)) return node.expression.getText() === "Date" && node.name.text === "now";
  if (ts.isNewExpression(node)) return node.expression.getText() === "Date" && (node.arguments?.length ?? 0) === 0;
  if (ts.isCallExpression(node)) return node.expression.getText() === "Date";
  return ts.isPropertyAssignment(node) && node.name.getText() === "timestamps" && node.initializer.kind === ts.SyntaxKind.TrueKeyword;
}

function timeReads(source: ts.SourceFile): number {
  let found = 0;
  const visit = (node: ts.Node): void => {
    if (readsTime(node)) found += 1;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("ora se citeste doar din ceasul comun", () => {
  const modules = FOLDERS.flatMap(folder => loadModulesUnder([folder]));
  assert.ok(modules.length > 300, "gate-ul chiar citeste sursele");
  const offenders = modules.filter(module => module.relativePath !== OWNER && !DELIVERED_MIGRATION.test(module.relativePath) && timeReads(module.source) > 0).map(module => module.relativePath);
  assert.deepEqual(offenders, [], `foloseste timeNow sau dateNow din ${OWNER}: altfel simularile nu pot da timpul inainte`);
});

test("poarta vede toate felurile de a citi ora, dar nu si datele calculate", () => {
  const reads = ["Date.now();", "const now = Date.now;", "new Date();", "new Date;", "Date();", "const schema = { timestamps: true };"];
  for (const code of reads) assert.equal(timeReads(parseModule("proba.ts", code).source), 1, code);
  for (const code of ["new Date(0);", "Date.UTC(2026, 0, 1);", "Date.parse(text);", "const schema = { timestamps: { currentTime: dateNow } };"]) {
    assert.equal(timeReads(parseModule("proba.ts", code).source), 0, code);
  }
});
