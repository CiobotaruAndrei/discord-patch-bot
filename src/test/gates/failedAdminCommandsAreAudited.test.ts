import test from "node:test";
import assert from "node:assert/strict";

import ts from "typescript";

import { calls, catchClauses, eachNode, loadCommandModules, loadModulesUnder, parseModule, type ModuleQuery } from "./sourceStructureQueries.js";

const NOT_COMMANDS = new Set(["autocompleteInteractionHandler.ts"]);
const REPORTS_ERROR = ["errorDetail", "formatUserError"];
const REPLIES = ["safeEdit", "reply", "followUp"];

function lastSegment(callee: string): string {
  return callee.split(".").at(-1) ?? "";
}

test("o comanda esuata ajunge in audit si in metrici ca eroare, nu ca reusita", () => {
  const silent = loadCommandModules()
    .filter(query => !NOT_COMMANDS.has(query.relativePath.split("/").at(-1) ?? ""))
    .filter(query => catchClauses(query).some(clause => {
      const invoked = clause.calls.map(lastSegment);
      return clause.returns
        && invoked.some(name => REPORTS_ERROR.includes(name))
        && !invoked.includes("handledCommandError");
    }))
    .map(query => query.relativePath);
  assert.deepEqual(silent, [], "handler-ul raspunde cu eroare, dar auditul si bot_command_errors_total ar vedea o reusita");
});

test("comenzile arunca eroarea, iar raspunsul catre utilizator se scrie intr-un singur loc", () => {
  const answering = loadCommandModules()
    .filter(query => catchClauses(query).some(clause => {
      const invoked = clause.calls.map(lastSegment);
      return invoked.includes("handledCommandError") && invoked.some(name => REPLIES.includes(name));
    }))
    .map(query => query.relativePath);
  assert.deepEqual(answering, [], "arunca eroarea sau commandFailure(...); raspunsul, logul si metrica sunt in command-routing/commandFailure.ts");
});

test("raspunsurile catre utilizator nu contin stack-ul erorii", () => {
  const leaking = loadCommandModules()
    .filter(query => calls(query).some(call =>
      REPLIES.includes(lastSegment(call.callee)) && call.args.some(argument => argument.includes("${errorDetail("))))
    .map(query => query.relativePath);
  assert.deepEqual(leaking, []);
});

test("un refuz este aruncat, ca auditul sa nu il treaca drept reusita", () => {
  const partial = new Set([
    "features/feedback/commands/reportInteractionHandler.ts",
    "features/guild-config/commands/setupInteractionHandler.ts"
  ]);
  const answered = loadCommandModules()
    .filter(query => !partial.has(query.relativePath) && calls(query).some(call => lastSegment(call.callee) === "failureText"))
    .map(query => query.relativePath);
  assert.deepEqual(answered, [], "foloseste throw refusal(...): raspunsul il scrie command-routing/commandFailure.ts");
});

function prefixedTexts(query: ModuleQuery): string[] {
  const found: string[] = [];
  eachNode(query, node => {
    if (!ts.isStringLiteral(node) && !ts.isNoSubstitutionTemplateLiteral(node) && !ts.isTemplateExpression(node)) return;
    if (/^["'`](?:OK|Eroare|Info|Atentie): /.test(node.getText())) found.push(`${query.relativePath}: ${node.getText().slice(0, 80)}`);
  });
  return found;
}

test("prefixul unui raspuns vine din tipul lui, nu este scris de mana", () => {
  const written = [["features"], ["app"], ["shared"]].flatMap(folder => loadModulesUnder(folder))
    .filter(query => query.relativePath !== "shared/commandReply.ts").flatMap(prefixedTexts);
  assert.deepEqual(written, [], "foloseste success, notice, warning sau refusal din shared/commandReply.ts");
  assert.equal(prefixedTexts(parseModule("proba.ts", "tr`OK: gata.`; msg(\"Eroare: nu.\"); tr`gata`;")).length, 2);
});
