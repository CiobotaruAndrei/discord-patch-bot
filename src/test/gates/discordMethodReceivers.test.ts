import test from "node:test";
import assert from "node:assert/strict";
import * as discord from "discord.js";
import ts from "typescript";

import { loadModulesUnder } from "./sourceStructureQueries.js";

function discordMethodNames(): ReadonlySet<string> {
  const names = new Set<string>();
  for (const exported of Object.values(discord)) {
    if (typeof exported !== "function") continue;
    let prototype: unknown = Object.getOwnPropertyDescriptor(exported, "prototype")?.value;
    while (typeof prototype === "object" && prototype !== null && prototype !== Object.prototype) {
      for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(prototype))) {
        if (name !== "constructor" && typeof descriptor.value === "function") names.add(name);
      }
      prototype = Object.getPrototypeOf(prototype);
    }
  }
  return names;
}

function enclosingBlock(node: ts.Node): ts.Node {
  let scope = node.parent;
  while (!ts.isBlock(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
  return scope;
}

function detachedCalls(source: ts.SourceFile, methods: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const reportCalls = (scope: ts.Node, name: string, origin: string): void => {
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) {
        found.push(`${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} ${origin}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(scope);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer
      && ts.isPropertyAccessExpression(node.initializer) && methods.has(node.initializer.name.text)) {
      reportCalls(enclosingBlock(node), node.name.text, node.initializer.getText(source));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const methods = discordMethodNames();

test("detectorul prinde o metoda Discord chemata fara obiectul ei si accepta .call", () => {
  assert.ok(methods.has("fetchAuditLogs") && methods.has("edit") && methods.has("send"));
  const read = (text: string): string[] =>
    detachedCalls(ts.createSourceFile("proba.ts", text, ts.ScriptTarget.Latest, true), methods);
  assert.equal(read("function f(c) { const send = c.send; send({}); }").length, 1);
  assert.equal(read("function f(c) { const edit = c.permissionOverwrites?.edit; return () => edit(1); }").length, 1);
  assert.deepEqual(read("function f(c) { const send = c.send; send.call(c, {}); c.send({}); }"), []);
});

test("nicio metoda Discord nu e chemata fara obiectul ei", () => {
  const modules = [...loadModulesUnder(["app"], path => path.endsWith(".ts")), ...loadModulesUnder(["features"], path => path.endsWith(".ts"))];
  assert.ok(modules.length > 200);
  assert.deepEqual(
    modules.flatMap(module => detachedCalls(module.source, methods)),
    [],
    "discord.js foloseste this in metode; o metoda desprinsa arunca TypeError, iar protectia se opreste fara sa repare nimic"
  );
});
