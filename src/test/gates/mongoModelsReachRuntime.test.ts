import test from "node:test";
import assert from "node:assert/strict";

import { identifierNames, loadModule, topLevelMembersOf } from "./sourceStructureQueries.js";

process.env.MONGO_URI ||= "mongodb://127.0.0.1:27017/itest-collections";
process.env.DISCORD_TOKEN ||= "test-token";
process.env.DISCORD_CLIENT_ID ||= "test-client-id";

const mongoContext = (await import("../../infra/mongo/mongoContext.js")).default;
const { composeMongoContextBundles } = await import("../../infra/mongo/mongoContextBundles.js");
const { selectCommandMongoDependencies } = await import("../../features/command-runtime/commandRuntimeDependencies.js");

const collections = Object.keys(mongoContext.collections);

test("o colectie declarata in models.ts ajunge singura la comenzi si la restul botului", () => {
  assert.ok(collections.length >= 30, `doar ${collections.length} colectii declarate`);
  const commands: ReadonlyMap<string, unknown> = new Map<string, unknown>(Object.entries(selectCommandMongoDependencies(mongoContext)));
  const repositories: ReadonlyMap<string, unknown> = new Map<string, unknown>(Object.entries(composeMongoContextBundles(mongoContext).repositories));
  for (const [role, reached] of [["comenzi", commands], ["repositories", repositories]] as const) {
    const missing = Object.entries(mongoContext.collections).filter(([name, model]) => reached.get(name) !== model).map(([name]) => name);
    assert.deepEqual(missing, [], `${role}: colectia exista, indecsii se construiesc, dar functia care depinde de ea nu ruleaza`);
  }
});

test("straturile intermediare nu mai scriu colectiile una cate una", () => {
  const layers = [
    { query: loadModule("infra", "mongo", "mongoContext.ts"), named: ["GuildModel"] },
    { query: loadModule("infra", "mongo", "mongoContextBundles.ts"), named: [] },
    { query: loadModule("features", "command-runtime", "commandRuntimeDependencies.ts"), named: [] }
  ];
  const repeated = layers.flatMap(({ query, named }) => {
    const used = new Set(identifierNames(query));
    return collections.filter(name => used.has(name) && !named.some(allowed => allowed === name)).map(name => `${query.relativePath}: ${name}`);
  });
  assert.deepEqual(repeated, [], "o lista scrisa de mana cere inca o modificare la fiecare colectie noua si lasa loc unei omisiuni tacute");
});

const runtimeContract = loadModule("app", "appRuntimeContracts.ts");

const ROLE_CONTEXTS = [
  "MongoContextLike", "ModerationMongoModels", "GatewayMongoContext", "SchedulerMongoContext",
  "SchedulerCommandRuntime", "SchedulerCapabilities", "GatewayCapabilities"
] as const;

test("nicio dependinta a unui rol nu e optionala: ce lipseste din bootstrap pica la compilare", () => {
  const members = ROLE_CONTEXTS.map(name => topLevelMembersOf(runtimeContract, name).map(member => ({ ...member, owner: name })));
  assert.ok(members.every(list => list.length > 0), "toate contractele pe rol exista");
  const optional = members.flat().filter(member => member.optional).map(member => `${member.owner}.${member.name}`);

  assert.deepEqual(
    optional,
    [],
    "o dependinta declarata in MongoContextLike dar nepasata de bootstrap ramane `undefined` la runtime: compunatorul "
      + "sare peste protectia care depinde de el, fara nicio eroare. Asa au ajuns inactive in productie toate "
      + "protectiile de securitate, desi codul lor era complet si testat"
  );
});

test("cititorul de setari e obligatoriu: fara el nicio protectie nu afla ce a configurat serverul", () => {
  const reader = topLevelMembersOf(runtimeContract, "GatewayMongoContext").find(member => member.name === "getGuildSettings");
  assert.equal(reader?.optional, false);
});
