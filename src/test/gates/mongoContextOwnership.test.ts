import test from "node:test";
import assert from "node:assert/strict";

import { calls, importedModules, loadModule, loadModulesUnder, returnedCallees } from "./sourceStructureQueries.js";

process.env.MONGO_URI ||= "mongodb://127.0.0.1:27017/itest-context-ownership";
process.env.DISCORD_TOKEN ||= "test-token";
process.env.DISCORD_CLIENT_ID ||= "test-client-id";

const { mongoContext } = await import("../../app/runtimeComposition.js");
const contextModule = loadModule("infra", "mongo", "mongoContext.ts");

const LAYERS = ["app", "domain", "features", "infra", "sources", "shared"];
const COMPOSITION_ROOT = "app/runtimeComposition.ts";
const NOT_DATABASE = ["logger", "env", "requestContext", "getAbortSignal", "parseEnvNumber", "formatPrice", "getCurrencyConfig", "DEFAULT_CURRENCY", "SUPPORTED_CURRENCIES", "runConcurrent", "SchemaDriftError", "raidIntervention", "mongoose", "crypto", "z"];

test("doar radacina de compunere construieste contextul Mongo", () => {
  const builders = LAYERS.flatMap(directory => loadModulesUnder([directory]))
    .filter(query => calls(query).some(call => call.callee === "createMongoContext"))
    .map(query => query.relativePath);
  assert.deepEqual(builders, [COMPOSITION_ROOT], "un al doilea context ar avea propriul cache de setari si propriile lock-uri");
});

test("contextul Mongo contine doar ce tine de baza de date", () => {
  const carried = [...Object.keys(mongoContext), ...Object.values(mongoContext).flatMap(group => Object.keys(group))];
  assert.deepEqual(NOT_DATABASE.filter(name => carried.includes(name)), [], "jurnalul, preturile si anti-raid-ul se iau de la modulul lor");
  assert.ok(!importedModules(contextModule).some(module => module.includes("anti-raid")), "legatura cu interventia anti-raid se face in app");
});

test("grupurile nu impart niciun nume, deci unirea lor nu ascunde un serviciu", () => {
  const names = Object.values(mongoContext).flatMap(group => Object.keys(group));
  assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), []);
});

test("contextul e inghetat", () => {
  assert.deepEqual(returnedCallees(contextModule, "createMongoContext"), ["Object.freeze"]);
});
