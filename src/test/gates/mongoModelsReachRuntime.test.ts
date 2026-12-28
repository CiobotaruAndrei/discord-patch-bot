import test from "node:test";
import assert from "node:assert/strict";

import { allMembers, callBoundLocals, identifierNames, loadModule, loadModulesUnder, stringLiteralTypesIn, topLevelMembersOf } from "./sourceStructureQueries.js";

const models = loadModule("infra", "mongo", "models.ts");
const context = loadModule("infra", "mongo", "mongoContext.ts");
const bundles = loadModule("infra", "mongo", "mongoContextBundles.ts");
const commandDeps = loadModule("features", "command-runtime", "commandRuntimeDependencies.ts");

const REACHED_THROUGH_STORE: ReadonlyMap<string, string> = new Map([["GuildDepartureModel", "departedGuildStore"], ["OperatorActivityModel", "operatorActivity"]]);

function runtimeName(model: string): string {
  return REACHED_THROUGH_STORE.get(model) ?? model;
}

function modelsCreatedInModelsModule(): string[] {
  return callBoundLocals(models, "buildMongoModelsFrom")
    .filter(local => local.callee === "mongoose.model")
    .map(local => local.name);
}

function contextMembers(): Set<string> {
  return new Set(topLevelMembersOf(context, "MongoRuntimeContext").map(member => member.name));
}

test("fiecare model creat in models.ts este expus pe contextul Mongo", () => {
  const exposed = contextMembers();
  const created = modelsCreatedInModelsModule();
  assert.ok(created.length >= 20, `nu am gasit modelele in models.ts (${created.length})`);

  const missing = created.filter(name => !exposed.has(runtimeName(name)));

  assert.deepEqual(
    missing,
    [],
    "un model creat dar neexpus pe MongoRuntimeContext nu ajunge niciodata la runtime-uri: "
      + "colectia exista, indecsii se construiesc, si protectia care depinde de el nu ruleaza"
  );
});

test("fiecare model ajunge intr-un compunator care il trimite mai departe la runtime", () => {
  const declared = new Set([...identifierNames(bundles), ...identifierNames(commandDeps)]);
  const missing = modelsCreatedInModelsModule().filter(name => !declared.has(runtimeName(name)));

  assert.deepEqual(
    missing,
    [],
    "un model expus pe context dar neselectat de niciun compunator (mongoContextBundles sau commandRuntimeDependencies) "
      + "nu ajunge in obiectul primit de runtime: colectia exista, indecsii se construiesc, si protectia care depinde de el nu ruleaza niciodata"
  );
});

test("un model optional intr-o functionalitate de comenzi sau notificari e chiar selectat de compunere", () => {
  const selected = new Set(stringLiteralTypesIn(commandDeps, "CommandMongoKey"));
  assert.ok(selected.has("GuildModel") && selected.has("GuildYoutubeStateModel") && selected.has("GuildSeenDlcModel"));
  const known = new Set(modelsCreatedInModelsModule());
  const missing = loadModulesUnder(["features"], path => path.endsWith(".ts"))
    .flatMap(allMembers)
    .filter(member => member.optional && known.has(member.name) && !selected.has(member.name))
    .map(member => member.name);

  assert.deepEqual(
    [...new Set(missing)],
    [],
    "un model optional care lipseste din CommandMongoKey opreste functia fara nicio eroare; asa au tacut notificarile YouTube si DLC"
  );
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
