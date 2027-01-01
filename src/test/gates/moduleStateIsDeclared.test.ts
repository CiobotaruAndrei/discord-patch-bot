import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { loadModulesUnder, parseModule } from "./sourceStructureQueries.js";
import type { ModuleQuery } from "./sourceStructureQueries.js";

const LAYERS = ["app", "domain", "features", "infra", "native", "shared", "sources"];

const PROCESS_WIDE_STATE: Readonly<Record<string, string>> = {
  "features/moderation-guard/permissionRequestRepository.ts:claimCounter": "un numar care face unice revendicarile din acelasi proces",
  "infra/redis/redisMetrics.ts:ref": "contoarele Redis sunt ale procesului",
  "native/nativeAddon.ts:nativeModule": "un addon nativ se incarca o singura data pe proces"
};

function reassignableModuleState(query: ModuleQuery): string[] {
  return query.source.statements
    .filter(ts.isVariableStatement)
    .filter(statement => (statement.declarationList.flags & ts.NodeFlags.Const) === 0)
    .flatMap(statement => statement.declarationList.declarations.map(declaration => `${query.relativePath}:${declaration.name.getText(query.source)}`));
}

const MUTATING_METHODS = new Set(["set", "add", "delete", "clear", "push", "pop", "shift", "unshift", "splice", "sort", "reverse", "fill"]);

const PROCESS_WIDE_COLLECTIONS: Readonly<Record<string, string>> = {
  "native/nativeFallbackMetrics.ts:nativeFallbackLastLogged": "addon-ul nativ e unul pe proces, deci si rarirea avertismentelor lui",
  "native/nativeFallbackMetrics.ts:nativeFallbackTotals": "contoarele aceluiasi addon nativ",
  "native/nativeAddon.ts:NATIVE_LOAD_FAILURES": "motivele pentru care acelasi addon nu s-a incarcat",
  "shared/auditLogReading.ts:deliveredByGuild": "tinut pe obiectul serverului din discord.js, deci fiecare client il are pe al lui si dispare odata cu el",
  "shared/unfinishedCommands.ts:finishedButNotMarked": "tinut pe modelul jurnalului, ca reluarea sa stie ce comenzi a terminat chiar procesul acesta",
  "shared/language/botLanguage.ts:templateKeys": "cheia calculata din textul sursa, aceeasi pentru oricine",
  "sources/updates/updateHelpers.ts:articleHrefRegexCache": "expresii regulate calculate din configuratie, aceleasi pentru oricine"
};

function rootName(expression: ts.Expression): string | null {
  let current = expression;
  while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) current = current.expression;
  return ts.isIdentifier(current) ? current.text : null;
}

function writtenRoot(node: ts.Node): string | null {
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    return MUTATING_METHODS.has(node.expression.name.text) ? rootName(node.expression.expression) : null;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
    return ts.isIdentifier(node.left) ? null : rootName(node.left);
  }
  if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) {
    return ts.isIdentifier(node.operand) ? null : rootName(node.operand);
  }
  return ts.isDeleteExpression(node) ? rootName(node.expression) : null;
}

function declaresName(node: ts.Node, name: string): boolean {
  return (ts.isParameter(node) || ts.isVariableDeclaration(node) || ts.isBindingElement(node)) && ts.isIdentifier(node.name) && node.name.text === name;
}

function shadowed(node: ts.Node, name: string): boolean {
  for (let scope = node.parent; scope && !ts.isSourceFile(scope); scope = scope.parent) {
    let found = false;
    const visit = (child: ts.Node): void => {
      if (found) return;
      if (declaresName(child, name)) { found = true; return; }
      if (child !== scope && ts.isFunctionLike(child)) return;
      ts.forEachChild(child, visit);
    };
    if (ts.isFunctionLike(scope) || ts.isForOfStatement(scope) || ts.isForStatement(scope)) visit(scope);
    if (found) return true;
  }
  return false;
}

function mutatedModuleCollections(query: ModuleQuery): string[] {
  const constants = new Set(query.source.statements
    .filter(ts.isVariableStatement)
    .filter(statement => (statement.declarationList.flags & ts.NodeFlags.Const) !== 0)
    .flatMap(statement => statement.declarationList.declarations.map(declaration => declaration.name.getText(query.source))));
  const found = new Set<string>();
  const visit = (node: ts.Node, insideFunction: boolean): void => {
    const root = insideFunction ? writtenRoot(node) : null;
    if (root !== null && constants.has(root) && !shadowed(node, root)) found.add(`${query.relativePath}:${root}`);
    ts.forEachChild(node, child => visit(child, insideFunction || ts.isFunctionLike(node)));
  };
  visit(query.source, false);
  return [...found];
}

test("starea la nivel de modul e doar cea declarata aici, cu motivul ei", () => {
  const found = LAYERS.flatMap(layer => loadModulesUnder([layer])).flatMap(reassignableModuleState);
  assert.deepEqual(
    found.sort(),
    Object.keys(PROCESS_WIDE_STATE).sort(),
    "un `let` de modul e impartit de toate instantele: a doua creata o schimba pe prima; pune-l in fabrica modulului"
  );
});

test("nicio lista de modul nu se umple in timpul rularii, in afara de cele declarate aici", () => {
  const found = LAYERS.flatMap(layer => loadModulesUnder([layer])).flatMap(mutatedModuleCollections);
  assert.deepEqual(
    found.sort(),
    Object.keys(PROCESS_WIDE_COLLECTIONS).sort(),
    "un Map sau un obiect de modul scris dintr-o functie e impartit de toate instantele; pune-l in fabrica modulului"
  );
});

test("poarta vede un `let` de modul, dar nu pe cel dintr-o functie", () => {
  const query = parseModule("proba.ts", "let context = 1;\nconst fix = 2;\nexport function create() { let own = 0; return () => { own += 1; return own; }; }\n");
  assert.deepEqual(reassignableModuleState(query), ["proba.ts:context"]);
});

test("poarta vede listele de modul scrise dintr-o functie, dar nu constantele completate la incarcare sau listele instantei", () => {
  const query = parseModule("proba.ts", [
    "const seen = new Map();", "const totals = {};", "const counters = { runs: 0 };", "const queue = [];",
    "const table = new Map();", "table.set(1, 2);", "const names = new Set([1]);", "const items = [];",
    "export function write(id) { seen.set(id, 1); totals[id] = 2; counters.runs += 1; }",
    "export const drop = id => { queue.push(id); return names.has(id) && table.get(id); };",
    "export function create() { const items = []; return () => items.push(1); }",
    "export function fill(items) { items.push(1); }"
  ].join("\n"));
  assert.deepEqual(mutatedModuleCollections(query).sort(), ["proba.ts:counters", "proba.ts:queue", "proba.ts:seen", "proba.ts:totals"]);
});
