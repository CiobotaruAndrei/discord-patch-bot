import test from "node:test";
import assert from "node:assert/strict";

import { createSourcePorts } from "../../sources/sourcePortAdapters.js";
import { identifierNames, importedModules, loadModule } from "../gates/sourceStructureQueries.js";

test("porturile de surse sunt interfete independente de registrul concret", () => {
  const ports = loadModule("sources", "sourceRegistryPorts.ts");
  assert.ok(!identifierNames(ports).has("SourceRegistryApi") && importedModules(ports).length === 0);
});

test("adaptorul traduce numele registrului in operatia portului", () => {
  let sweeps = 0;
  createSourcePorts({ cleanEnrichedCache: () => { sweeps += 1; } }).deals.sweepEnrichedCache();
  assert.equal(sweeps, 1);
});
