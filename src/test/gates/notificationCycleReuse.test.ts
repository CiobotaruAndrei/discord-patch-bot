import test from "node:test";
import assert from "node:assert/strict";

import { loadModule, calls, callsWithin, propertyValues, importedModules, functionNames, stringLiteralsIn, identifierNames } from "./sourceStructureQueries.js";
import type { ModuleQuery } from "./sourceStructureQueries.js";

const SERVICES: ReadonlyArray<readonly [string, string, string]> = [
  ["updateNotificationService.ts", "update", "update-notifications"],
  ["discountNotificationService.ts", "discount", "discount-notifications"],
  ["dlcNotificationService.ts", "dlc", "dlc"]
];

const services = new Map<string, ModuleQuery>(
  SERVICES.map(([file, , module]) => [file, loadModule("features", module, file)])
);

const core = loadModule("features", "notification-cycle", "notificationCycle.ts");
const collectStep = loadModule("features", "notification-cycle", "notificationBatch.ts");

function serviceOf(file: string): ModuleQuery {
  const query = services.get(file);
  assert.ok(query, `serviciul ${file} exista`);
  return query;
}

test("fiecare serviciu ruleaza tot ciclul prin nucleu, nu doar adunarea mesajului", () => {
  for (const [file] of SERVICES) {
    const invoked = calls(serviceOf(file)).map(call => call.callee);
    assert.ok(
      invoked.includes("runGuildNotificationCycle"),
      `${file} trebuie sa treaca prin runGuildNotificationCycle: adunarea, trimiterea si marcajul ` +
        "sunt un singur pas cu efecte legate, nu trei apeluri pe care serviciul le poate desincroniza"
    );
  }
});

test("niciun serviciu nu mai sare peste nucleu ca sa adune sau sa trimita separat", () => {
  const offenders: string[] = [];
  for (const [file] of SERVICES) {
    const query = serviceOf(file);
    for (const call of calls(query)) {
      if (call.callee === "collectNotificationBatch" || call.callee === "sendEmbedBatch") offenders.push(`${file}: ${call.callee}`);
    }
    for (const module of importedModules(query)) {
      if (module.includes("notificationBatchExecutor")) offenders.push(`${file}: importa executorul de trimitere direct`);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "cine cheama separat adunarea si trimiterea poate marca o noutate care nu a ajuns in coada; " +
      `exact asa se pierde (${offenders.join(", ")})`
  );
});

test("niciun serviciu nu isi mai scrie propria bucla de adunare", () => {
  const offenders: string[] = [];
  for (const [file] of SERVICES) {
    for (const call of calls(serviceOf(file))) {
      if (call.callee === "matchedDocument") offenders.push(file);
    }
  }
  assert.deepEqual(
    offenders,
    [],
    "citirea directa a unui rezultat de scriere inseamna ca serviciul si-a refacut bucla: " +
      `marcajul, dead-letter-ul si oprirea pe eroare permanenta trebuie sa vina din nucleu (${offenders.join(", ")})`
  );
});

test("fiecare serviciu isi declara tipul de notificare o singura data", () => {
  for (const [file, kind] of SERVICES) {
    const query = serviceOf(file);
    assert.deepEqual(
      stringLiteralsIn(query, "NOTIFICATION_KIND"),
      [kind],
      `${file} declara tipul "${kind}" intr-o singura constanta`
    );
    const literals = propertyValues(query, "kind").filter(value => value.startsWith('"'));
    assert.deepEqual(
      literals,
      [],
      `${file} nu mai repeta tipul ca sir: ciclul, dead-letter-ul si filtrul de abonament il iau din aceeasi constanta; ` +
        `repetat, istoricul si dead-letter-ul pot ajunge sa se refere la tipuri diferite (${literals.join(", ")})`
    );
  }
});

test("contextul de cron al fiecarui serviciu vine din registrul de tipuri, nu dintr-un sir scris de mana", () => {
  for (const [file] of SERVICES) {
    const query = serviceOf(file);
    assert.ok(
      calls(query).some(call => call.callee === "cronContextFor"),
      `${file} isi deriva contextul de log din tipul de notificare`
    );
    const handWritten = [...identifierNames(query)].filter(name => name.startsWith("CRON_") && name !== "CRON_CONTEXT");
    assert.deepEqual(handWritten, [], `${file} nu mai are constante CRON_* proprii`);
  }
});

test("nucleul marcheaza o noutate doar dupa ce mesajul ei a ajuns in coada", () => {
  const invoked = calls(core).map(call => call.callee);
  assert.ok(invoked.includes("cronContextFor"), "contextul de log vine din registrul de tipuri, nu din siruri repetate");
  const send = callsWithin(core, "runGuildNotificationCycle").filter(call => call.callee === "sendEmbedBatch").flatMap(call => call.args);
  assert.ok(send.some(arg => arg.includes("onQueued: entries => rememberQueued")), "marcajul pleaca din confirmarea cozii");
  const executor = loadModule("features", "notification-cycle", "notificationBatchExecutor.ts");
  const order = callsWithin(executor, "sendEmbedBatch").map(call => call.callee).filter(callee => callee === "channel.send" || callee === "onQueued");
  assert.deepEqual(order, ["channel.send", "onQueued"]);
});

test("nucleul acopera adunare, trimitere si persistare", () => {
  const exported = functionNames(core);
  assert.ok(functionNames(collectStep).includes("collectNotificationBatch"), "adunarea are modulul ei");
  assert.ok(!exported.includes("collectNotificationBatch"), "ciclul compune pasii, nu ii implementeaza");
  assert.ok(exported.includes("runGuildNotificationCycle"), "si compune ciclul complet peste el");

  const inside = callsWithin(core, "runGuildNotificationCycle").map(call => call.callee);
  for (const step of ["collectNotificationBatch", "channel.alreadyQueued", "sendEmbedBatch", "cycle.persist"]) {
    assert.ok(inside.includes(step), `ciclul complet include pasul ${step}`);
  }
});
