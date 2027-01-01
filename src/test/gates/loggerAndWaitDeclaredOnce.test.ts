import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { loadModulesUnder } from "./sourceStructureQueries.js";
import { itemAt } from "../itemAt.js";

const LOGGER_OWNER = "shared/logging.ts";
const WAIT_OWNER = "shared/wait.ts";
const FOLDERS = ["app", "config", "domain", "features", "infra", "shared", "sources"];

function describesLogger(node: ts.Node): boolean {
  if (!ts.isFunctionTypeNode(node) && !ts.isMethodSignature(node) && !ts.isCallSignatureDeclaration(node)) return false;
  return node.parameters.length >= 3 && itemAt(node.parameters, 0).name.getText() === "level";
}

function waitsByHand(node: ts.Node): boolean {
  if (!ts.isNewExpression(node) || node.expression.getText() !== "Promise") return false;
  const executor = node.arguments?.[0];
  if (!executor || !ts.isArrowFunction(executor)) return false;
  const statement = ts.isBlock(executor.body) && executor.body.statements.length === 1 ? executor.body.statements[0] : null;
  const body = statement && ts.isExpressionStatement(statement) ? statement.expression : executor.body;
  return ts.isCallExpression(body)
    && body.expression.getText() === "setTimeout"
    && body.arguments[0]?.getText() === executor.parameters[0]?.name.getText();
}

function handwritten(source: ts.SourceFile, matches: (node: ts.Node) => boolean): number {
  let found = 0;
  const visit = (node: ts.Node): void => {
    if (matches(node)) found += 1;
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function parse(code: string): ts.SourceFile {
  return ts.createSourceFile("sample.ts", code, ts.ScriptTarget.Latest, true);
}

test("tipul de log si asteptarea au cate o singura declaratie", () => {
  const modules = FOLDERS.flatMap(folder => loadModulesUnder([folder]));
  assert.ok(modules.length > 300, "gate-ul chiar citeste sursele");
  const offenders = modules.flatMap(module => [
    ...(module.relativePath !== LOGGER_OWNER && handwritten(module.source, describesLogger) > 0 ? [`${module.relativePath}: foloseste LoggerFunction din ${LOGGER_OWNER}`] : []),
    ...(module.relativePath !== WAIT_OWNER && handwritten(module.source, waitsByHand) > 0 ? [`${module.relativePath}: foloseste waitFor din ${WAIT_OWNER}`] : [])
  ]);
  assert.deepEqual(offenders, []);
});

test("gate-ul vede toate formele de redeclarare", () => {
  for (const code of [
    "type Log = (level: string, context: string, message: string) => void;",
    "interface Deps { logger(level: string, context: string, message: string, meta?: unknown): void }",
    "interface Log { (level: string, context: string, message: string): void }"
  ]) assert.equal(handwritten(parse(code), describesLogger), 1, code);
  for (const code of [
    "await new Promise(resolve => setTimeout(resolve, 5));",
    "const wait = (ms: number) => new Promise<void>(done => { setTimeout(done, ms); });"
  ]) assert.equal(handwritten(parse(code), waitsByHand), 1, code);
  assert.equal(handwritten(parse("new Promise<void>(resolve => { timer = setTimeout(resolve, 5); });"), waitsByHand), 0, "un termen care se anuleaza nu este o simpla asteptare");
});
