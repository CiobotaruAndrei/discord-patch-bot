import test from "node:test";
import assert from "node:assert/strict";

import { createMongoPorts } from "../../infra/mongo/mongoPortAdapters.js";
import { calls, identifierNames, importedModules, loadModule, typeReferenceTexts } from "./sourceStructureQueries.js";

const ports = loadModule("infra", "mongo", "mongoPorts.ts");
const housekeeping = loadModule("app", "scheduler", "housekeeping.ts");

test("porturile Mongo sunt interfete independente, nu felii din tipul concret", () => {
  assert.ok(!identifierNames(ports).has("MongoContextExports"), "un port taiat din contextul concret nu inverseaza nimic");
  assert.ok(!importedModules(ports).some(module => module.includes("mongoContext")), "portul nu importa contextul concret");
  assert.ok(!typeReferenceTexts(ports).some(text => text.startsWith("Pick<")), "porturile isi descriu propriile operatii");
});

test("adaptorul leaga operatia portului de contextul primit", () => {
  let sweeps = 0;
  createMongoPorts({ cleanGuildCache: () => { sweeps += 1; } }).guildConfig.sweepExpired();
  assert.equal(sweeps, 1);
});

test("porturile au consumatori reali, nu raman doar declarate", () => {
  const invoked = calls(housekeeping).map(call => call.callee);
  assert.ok(invoked.includes("guildConfig.sweepExpired"), "portul de configurare e chiar apelat");
  assert.ok(invoked.includes("deals.sweepEnrichedCache"), "portul de surse e chiar apelat");
});
