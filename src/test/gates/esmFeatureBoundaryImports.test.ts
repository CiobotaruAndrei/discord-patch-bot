import test from "node:test";
import assert from "node:assert/strict";

import { loadModule, loadModulesUnder, calls, importedModules, requireSpecifiers } from "./sourceStructureQueries.js";
import type { ModuleQuery } from "./sourceStructureQueries.js";

function featureModules(): ModuleQuery[] {
  return loadModulesUnder(["features"]);
}

function buildsRequire(query: ModuleQuery): boolean {
  const loadsModuleBuiltin = importedModules(query).some(module => module === "node:module" || module === "module");
  return loadsModuleBuiltin && calls(query).some(call => call.callee.includes("createRequire"));
}

test("granita ESM: niciun modul din src/features nu mai foloseste require sau createRequire (review 16-iteme #14)", () => {
  const offenders: string[] = [];
  for (const query of featureModules()) {
    if (requireSpecifiers(query).length > 0) offenders.push(`${query.relativePath}: require(...)`);
    if (buildsRequire(query)) offenders.push(`${query.relativePath}: createRequire`);
  }
  assert.deepEqual(
    offenders,
    [],
    "modulele de feature folosesc doar import ESM static: un `require` intr-un modul ESM il scoate din graful pe care " +
      `compilatorul il poate verifica, si aduce inapoi rezolvarea implicita de director pe care ESM nu o are (${offenders.join(", ")})`
  );
});

test("granita ESM: modulele de feature convertite nu mai poarta shim-ul createRequire in capul fisierului", () => {
  const converted: ReadonlyArray<readonly string[]> = [
    ["features", "notifications", "index.ts"],
    ["features", "notification-outbox", "outboxRuntimeFactory.ts"],
    ["features", "command-snooze", "commands", "snoozeInteractionHandler.ts"],
    ["features", "command-snooze", "commandSnoozeGuard.ts"],
    ["features", "command-help", "commands", "helpInteractionHandler.ts"],
    ["features", "feedback", "commands", "reportInteractionHandler.ts"],
    ["features", "admin-access", "globalAccessCodeModal.ts"],
    ["features", "admin-access", "adminScopeIds.ts"],
    ["features", "admin-access", "commands", "adminCommandAccessHandler.ts"]
  ];
  for (const segments of converted) {
    const query = loadModule(...segments);
    assert.deepEqual(requireSpecifiers(query), [], `${query.relativePath} inca incarca module prin require`);
    assert.ok(!buildsRequire(query), `${query.relativePath} inca construieste un require`);
  }
});
