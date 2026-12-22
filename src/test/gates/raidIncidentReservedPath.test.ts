import test from "node:test";
import assert from "node:assert/strict";

import { calls, constructedNames, loadModule, propertyValues } from "./sourceStructureQueries.js";

const schemas = loadModule("infra", "mongo", "operationalSchemas.ts");
const repository = loadModule("features", "command-security", "anti-raid", "antiRaidIncidentRepository.ts");

test("doar schema incidentelor anti-raid opreste avertismentul de cale rezervata, iar campul errors ramane", () => {
  assert.deepEqual(propertyValues(schemas, "suppressReservedKeysWarning"), ["true"], "o singura schema are nevoie de exceptie");
  assert.ok(propertyValues(schemas, "errors").some(value => value.includes("[String]")), "campul persistat ramane errors, fara migrare de date");
});

test("repository-ul incidentelor nu hidrateaza documente, deci errors nu umbreste erorile de validare Mongoose", () => {
  const invoked = calls(repository).map(call => call.callee);
  const hydrating = invoked.filter(callee => /^model\.(create|insertMany|findOneAndUpdate|findByIdAndUpdate|hydrate)$/.test(callee) || callee.endsWith(".save"));
  assert.deepEqual(hydrating, [], "aceste apeluri produc un Document hidratat, unde campul errors ascunde doc.errors");
  assert.ok(!constructedNames(repository).includes("model"), "new model(...) ar hidrata un document");
  const reads = invoked.filter(callee => callee === "model.find" || callee === "model.findOne");
  const leanReads = invoked.filter(callee => /^model\.find(One)?\(/.test(callee) && callee.endsWith(".lean"));
  assert.ok(reads.length > 0, "repository-ul citeste incidente");
  assert.equal(leanReads.length, reads.length, "fiecare citire din repository se termina cu .lean()");
});
