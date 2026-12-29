import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

import { GUILD_SETTINGS_OWNERS } from "./guildSettingsOwners.js";
import { eachNode, loadModulesUnder, parseModule, type ModuleQuery } from "./sourceStructureQueries.js";
import { guildEntry, guildField, guildPath, guildPaths, unsetGuildFields, type GuildWriteModel } from "../../features/guild-config/guildDocumentWrites.js";

type Expect<T extends true> = T;
type Every<Checks extends readonly boolean[]> = false extends Checks[number] ? false : true;
type Fields = Record<string, unknown>;
declare const model: GuildWriteModel;
type Accepted<Filter extends Fields, Update extends Fields | readonly Fields[]> =
  [Filter, Update] extends [Parameters<typeof model.updateOne<Filter, Update>>[0], Parameters<typeof model.updateOne<Filter, Update>>[1]] ? true : false;
type Rejected<Filter extends Fields, Update extends Fields | readonly Fields[]> = Accepted<Filter, Update> extends true ? false : true;
type ById = { _id: string };

export type _AcceptedWrites = Expect<Every<[
  Accepted<ById, { $set: { currency: string }; $unset: { updatesLastError: "" } }>,
  Accepted<ById & { "priceAlerts.gameKey": string }, { $pull: { priceAlerts: { gameKey: string } } }>,
  Accepted<{ $or: Array<{ "moderationMutes.expiresAt": Date }> }, { $set: { [path: `commandSnoozes.${string}`]: Date } }>,
  Accepted<ById, [{ $set: { enabledGames: { $setUnion: string[] } } }]>
]>>;

export type _RejectedWrites = Expect<Every<[
  Rejected<ById, { $set: { curency: string } }>,
  Rejected<ById, { $set: { discountsSubscribed: string } }>,
  Rejected<ById, { $set: { [field: string]: string } }>,
  Rejected<ById, { $unset: { "commandSnoze.updates": "" } }>,
  Rejected<ById, { $sett: { currency: string } }>,
  Rejected<ById, [{ $set: { enabledGame: string[] } }]>,
  Rejected<ById & { chanelId: string }, { $set: { currency: string } }>,
  Rejected<{ $or: Array<{ expiresAt: Date }> }, { $set: { currency: string } }>
]>>;

const DEFINITION = "features/guild-config/guildDocumentWrites.ts";
const CHECKED_METHODS = new Set(["updateOne", "updateMany", "findOneAndUpdate", "find", "exists", "countDocuments"]);

function checkedMembers(members: ts.NodeArray<ts.TypeElement>): string[] {
  return members.flatMap(member => {
    if (!member.name || !CHECKED_METHODS.has(member.name.getText())) return [];
    const written = ts.isMethodSignature(member) ? member.parameters[0]?.type?.getText() : ts.isPropertySignature(member) ? member.type?.getText() : undefined;
    return written && /GuildFilter<|GuildWriteModel/.test(written) ? [] : [member.name.getText()];
  });
}

function literalMembers(node: ts.Node): string[] {
  if (ts.isInterfaceDeclaration(node) || ts.isTypeLiteralNode(node)) return checkedMembers(node.members);
  if (ts.isTypeAliasDeclaration(node)) return literalMembers(node.type);
  if (ts.isIntersectionTypeNode(node)) return node.types.flatMap(literalMembers);
  return [];
}

function ownGuildModels(query: ModuleQuery): string[] {
  const declared = new Map<string, ts.Node>();
  const used: ts.TypeNode[] = [];
  eachNode(query, node => {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) declared.set(node.name.text, node);
    if ((ts.isParameter(node) || ts.isPropertySignature(node)) && node.type && /^GuildModel$/.test(node.name.getText())) used.push(node.type);
  });
  const described = (type: ts.TypeNode): string[] => {
    if (ts.isIntersectionTypeNode(type)) return type.types.flatMap(described);
    const declaration = ts.isTypeReferenceNode(type) ? declared.get(type.typeName.getText()) : undefined;
    return literalMembers(declaration ?? type);
  };
  return [...new Set(used.flatMap(described))];
}

test("documentul serverului are o singura descriere a scrierilor, cea verificata", () => {
  const loose = loadModulesUnder(["features"], relativePath => relativePath !== DEFINITION)
    .flatMap(query => ownGuildModels(query).map(method => `${query.relativePath}: ${method}`));
  assert.deepEqual(loose, [], "GuildModel foloseste tipurile din guildDocumentWrites.ts, care cunosc campurile");
});

test("verificarea vede o descriere proprie, oricum ar fi declarata", () => {
  const cases = [
    "interface M { updateOne(filter: Record<string, unknown>, update: object): Promise<unknown>; }\nfunction save(GuildModel: M) {}",
    "type M = { findOneAndUpdate(filter: object, update: object): Promise<unknown> };\ninterface Deps { GuildModel: M & Reads }",
    "interface Deps { GuildModel: { find(filter: Record<string, unknown>): unknown } }"
  ];
  for (const source of cases) assert.equal(ownGuildModels(parseModule("proba.ts", source)).length, 1, source);
  assert.deepEqual(ownGuildModels(parseModule("proba.ts", "interface Deps { GuildModel: GuildWriteModel; SeenModel: { updateOne(filter: object): unknown } }")), []);
});

test("functiile ajutatoare scriu exact campul cerut", () => {
  assert.deepEqual(guildField("dlcChannelId", null), { dlcChannelId: null });
  assert.deepEqual(guildEntry("moderationMutes", { userId: "u1" }), { moderationMutes: { userId: "u1" } });
  assert.deepEqual(guildPath("commandSnoozes", "updates", "x"), { "commandSnoozes.updates": "x" });
  assert.deepEqual(guildPaths("botObservations.$[entry]", { a: 1, b: null }), { "botObservations.$[entry].a": 1, "botObservations.$[entry].b": null });
  assert.deepEqual(unsetGuildFields("dlcActivationId", "dlcLastError"), { dlcActivationId: "", dlcLastError: "" });
  assert.equal(Object.keys(GUILD_SETTINGS_OWNERS).includes("dlcActivationId"), true);
});
