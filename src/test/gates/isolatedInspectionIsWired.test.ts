import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, importedModules } from "./sourceStructureQueries.js";

const MODULE = "isolatedInspection.js";

test("procesele izolate sunt create la pornire, date inspectiei si oprite la shutdown", () => {
  const services = loadModule("app", "runtime", "runtimeServices.ts");
  assert.ok(
    importedModules(services).some(module => module.endsWith(MODULE)),
    "fara importul asta, procesul cu filtru de syscall redevine cod mort: exista, dar nu il apeleaza nimeni"
  );
  assert.match(services.source.text, /createUntrustedContentInspection\(\{ isolated, coverageGaps: recorders\.coverageGaps \}\)/);
  const runtime = loadModule("app", "appRuntime.ts").source.text;
  assert.match(runtime, /inspectContent: services\.contentInspection\.inspect/, "protectiile primesc inspectia creata la pornire");
  assert.match(
    runtime,
    /stopIsolatedInspection: services\.contentInspection\.stop/,
    "fara oprire la shutdown, procesele copil raman in viata si tin nodul deschis dupa semnal"
  );
});

test("decizia de rutare sta intr-un modul fara efecte, separat de pool", () => {
  const routing = loadModule("features", "threat-inspection", "nativeInspectorRouting.ts");
  const forbidden = importedModules(routing).filter(module => module.endsWith("nativeInspectorProcess.js") || module.endsWith(MODULE));
  assert.deepEqual(
    forbidden,
    [],
    "regula de rutare trebuie sa ramana testabila fara sa porneasca procese: " + forbidden.join(", ")
  );
});
