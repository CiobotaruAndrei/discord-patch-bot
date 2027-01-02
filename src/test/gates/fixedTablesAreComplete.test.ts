import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { ADMIN_ALERT_KINDS } from "../../shared/adminAlertKinds.js";
import { loadModulesUnder, parseModule } from "./sourceStructureQueries.js";

const FOLDERS = ["app", "config", "domain", "features", "infra", "native", "shared", "sources"];

const EXPLAINED: Readonly<Record<string, string>> = {
  "features/anti-raid/antiRaidThresholdOptions.ts: THRESHOLD_OPTION_ALIASES": "numele vechi de optiuni sunt parcurse, iar o optiune fara nume vechi este normala",
  "features/subscriptions/commands/rolePingHandlers.ts: KNOWN_ROLE_SUBS": "subcomanda vine de la Discord, iar una necunoscuta este refuzata cu mesaj",
  "native/typescriptFallbacks.ts: CLEAN_TEXT_ENTITIES": "codurile HTML vin din pagini externe, iar unul necunoscut devine spatiu"
};

function hasAnyTextKey(node: ts.TypeNode | undefined): boolean {
  if (!node) return false;
  if (ts.isTypeLiteralNode(node)) return node.members.some(ts.isIndexSignatureDeclaration);
  if (!ts.isTypeReferenceNode(node)) return false;
  const name = node.typeName.getText();
  const key = node.typeArguments?.[0];
  if (name === "Record") return key?.kind === ts.SyntaxKind.StringKeyword;
  return (name === "Readonly" || name === "Partial") && hasAnyTextKey(key);
}

function writtenEntries(node: ts.Expression | undefined): number {
  if (!node) return 0;
  if (ts.isCallExpression(node)) return writtenEntries(node.arguments[0]);
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node)) return writtenEntries(node.expression);
  return ts.isObjectLiteralExpression(node) ? node.properties.filter(ts.isPropertyAssignment).length : 0;
}

function openTables(source: ts.SourceFile): string[] {
  return source.statements.filter(ts.isVariableStatement).flatMap(statement => statement.declarationList.declarations
    .filter(declaration => hasAnyTextKey(declaration.type) && writtenEntries(declaration.initializer) > 0)
    .map(declaration => declaration.name.getText()));
}

test("un tabel scris in cod spune exact ce chei are, ca una lipsa sa fie eroare de tip", () => {
  const found = FOLDERS.flatMap(folder => loadModulesUnder([folder], file => !file.includes("/migrations/")))
    .flatMap(module => openTables(module.source).map(name => `${module.relativePath}: ${name}`));
  assert.deepEqual(found.sort(), Object.keys(EXPLAINED).sort(), "foloseste Record<ListaDeValori, ...> in loc de Record<string, ...> cu valoare de rezerva");
});

test("verificarea recunoaste tabelele deschise, nu si pe cele cu chei cunoscute sau goale", () => {
  const seen = (code: string) => openTables(parseModule("test.ts", code).source);
  assert.deepEqual(seen("const A: Record<string, number> = { a: 1 };"), ["A"]);
  assert.deepEqual(seen("const A: Readonly<Partial<Record<string, number>>> = Object.freeze({ a: 1 });"), ["A"]);
  assert.deepEqual(seen("const A: { [name: string]: number } = { a: 1 };"), ["A"]);
  assert.deepEqual(seen("const A: Record<Kind, number> = { a: 1 }; const B: Record<string, number> = {};"), []);
});

test("fiecare tip de alerta declarat este trimis de undeva", () => {
  const written = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node)) written.add(node.text);
    ts.forEachChild(node, visit);
  };
  for (const module of ["app", "features", "infra", "sources"].flatMap(folder => loadModulesUnder([folder], file => !file.endsWith("/adminAlertContent.ts")))) visit(module.source);
  const sentByPrefix = new Set(["process:uncaughtException", "process:unhandledRejection", "security:channel-delete", "security:guild-member-add", "security:message-create", "security:message-update"]);
  assert.deepEqual(ADMIN_ALERT_KINDS.filter(kind => !written.has(kind) && !sentByPrefix.has(kind)), []);
});
