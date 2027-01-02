import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { STORED_DOCUMENTS } from "../mongo/storedDocuments.js";
import { loadModulesUnder, parseModule } from "./sourceStructureQueries.js";

const READS = new Set(["lean", "toArray", "findOneAndUpdate", "findOneAndDelete", "findOne", "findById", "aggregate"]);
const WRAPPERS = new Set(["Promise", "PromiseLike", "Array", "ReadonlyArray"]);

const EXPLAINED: Readonly<Record<string, string>> = {
  "features/game-info/dealPriceHistoryService.ts: DailyPriceDoc": "este rezultatul unei agregari, iar ambele campuri sunt unknown si se verifica la citire",
  "features/notification-delivery/interruptedActivations.ts: object": "se citeste doar ce are raspunsul, prin recordOf, fara niciun camp declarat",
  "infra/mongo/guildSettings.ts: GuildSettings & Record<string, unknown>": "GuildSettings este verificat, iar restul campurilor raman necunoscute",
  "infra/mongo/sliceRoutedGuildModel.ts: SliceDoc": "este Record<string, unknown> sau null, deci nu promite niciun camp",
  "infra/mongo/databaseBackup.ts: { name: string; type?: string }": "lista de colectii vine de la MongoDB, nu dintr-o schema a botului",
  "features/feedback/reportRepository.ts: LeanRecord": "este Record<string, unknown>, deci nu promite niciun camp"
};

function readTypes(node: ts.TypeNode): ts.TypeNode[] {
  if (ts.isTypeReferenceNode(node) && WRAPPERS.has(node.typeName.getText())) return (node.typeArguments ?? []).flatMap(readTypes);
  if (ts.isArrayTypeNode(node)) return readTypes(node.elementType);
  if (ts.isParenthesizedTypeNode(node) || ts.isTypeOperatorNode(node)) return readTypes(node.type);
  if (ts.isUnionTypeNode(node)) return node.types.flatMap(readTypes);
  return ts.isLiteralTypeNode(node) || node.kind === ts.SyntaxKind.UndefinedKeyword ? [] : [node];
}

function promisesNothing(node: ts.TypeNode): boolean {
  if (node.kind === ts.SyntaxKind.UnknownKeyword) return true;
  if (ts.isTypeLiteralNode(node)) return node.members.every(member => ts.isPropertySignature(member) && member.type?.kind === ts.SyntaxKind.UnknownKeyword);
  return node.getText().replace(/\s/g, "") === "Record<string,unknown>";
}

function answersDirectly(node: ts.TypeNode): boolean {
  if (ts.isUnionTypeNode(node)) return node.types.some(answersDirectly);
  return ts.isTypeReferenceNode(node) && /^Promise(Like)?$/.test(node.typeName.getText());
}

interface DeclaredReads {
  documents: string[];
  queries: string[];
  generics: Map<string, number>;
}

function declaredReads(source: ts.SourceFile): DeclaredReads {
  const reads: DeclaredReads = { documents: [], queries: [], generics: new Map() };
  const visit = (node: ts.Node, owner: string, parameters: readonly string[]): void => {
    const declaration = ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) ? node : null;
    const name = declaration?.name.text ?? owner;
    const known = declaration ? (declaration.typeParameters ?? []).map(parameter => parameter.name.text) : parameters;
    const signature = ts.isPropertySignature(node) && node.type && ts.isFunctionTypeNode(node.type) ? node.type : ts.isMethodSignature(node) ? node : null;
    const method = signature && (ts.isPropertySignature(node) || ts.isMethodSignature(node)) ? node.name.getText() : "";
    if (method === "lean") reads.queries.push(name);
    if (signature?.type && READS.has(method) && (answersDirectly(signature.type) || known.includes(signature.type.getText()))) {
      for (const read of readTypes(signature.type)) {
        const generic = known.indexOf(read.getText());
        if (generic >= 0) reads.generics.set(name, generic);
        else if (!promisesNothing(read)) reads.documents.push(read.getText().replace(/\s+/g, " "));
      }
    }
    ts.forEachChild(node, child => { visit(child, name, known); });
  };
  visit(source, "", []);
  return reads;
}

function genericReads(source: ts.SourceFile, generics: ReadonlyMap<string, number>): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isTypeReferenceNode(node) || ts.isExpressionWithTypeArguments(node)) {
      const position = generics.get((ts.isTypeReferenceNode(node) ? node.typeName : node.expression).getText());
      const argument = position === undefined ? undefined : node.typeArguments?.[position];
      if (argument) found.push(...readTypes(argument).filter(read => !promisesNothing(read)).map(read => read.getText().replace(/\s+/g, " ")));
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("forma fiecarui document citit din baza este comparata cu schema", () => {
  const modules = ["app", "features", "infra", "scripts", "shared", "sources"].flatMap(folder => loadModulesUnder([folder]))
    .filter(module => !module.relativePath.includes("/migrations/"));
  const reads = modules.map(module => ({ path: module.relativePath, source: module.source, ...declaredReads(module.source) }));
  const generics = new Map(reads.flatMap(read => [...read.generics]));
  const queries = new Set(reads.flatMap(read => read.queries));
  const declared = reads.flatMap(read => [...read.documents, ...genericReads(read.source, generics)].filter(type => !queries.has(type)).map(type => [read.path, type] as const));
  assert.ok(declared.length > 30, "gate-ul gaseste citirile din baza");
  const checked = new Set(Object.keys(STORED_DOCUMENTS));
  const places = new Set(declared.map(([path, type]) => `${path}: ${type}`));
  const unchecked = declared.filter(([path, type]) => !checked.has(type) && EXPLAINED[`${path}: ${type}`] === undefined).map(place => place.join(": "));
  assert.deepEqual([...new Set(unchecked)], [], "adauga tipul in test/mongo/storedDocuments.ts, ca TypeScript sa il compare cu schema");
  assert.deepEqual(Object.keys(EXPLAINED).filter(place => !places.has(place)), [], "motivul nu mai este folosit");
  assert.deepEqual([...checked].filter(type => !declared.some(([, used]) => used === type)), [], "tipul nu mai este citit din baza");
});

test("poarta vede toate felurile in care un document primeste o forma", () => {
  const seen = (code: string): string[] => {
    const { source } = parseModule("proba.ts", code);
    const { documents, generics } = declaredReads(source);
    return [...documents, ...genericReads(source, generics)];
  };
  assert.deepEqual(seen("interface M { find: () => { lean: () => Promise<Game[]> } }"), ["Game"]);
  assert.deepEqual(seen("interface M { findOne(): { lean(): PromiseLike<Game | null> } }"), ["Game"]);
  assert.deepEqual(seen("interface M { findOneAndUpdate: () => Promise<{ name: string } | null> }"), ["{ name: string }"]);
  assert.deepEqual(seen("interface Q<T = object> { findOneAndUpdate: () => T } type M = Q<Promise<Game | null>>;"), ["Game"]);
  assert.deepEqual(seen("interface Q<T> { lean: () => Promise<readonly T[]> } type M = Q<Game>;"), ["Game"]);
  assert.deepEqual(seen("interface M { lean: () => Promise<Record<string, unknown> | null>; findOne: () => Promise<{ name?: unknown }> }"), []);
});
