import test from "node:test";
import assert from "node:assert/strict";

import { callsWithin, loadModule } from "./sourceStructureQueries.js";

const services = loadModule("features", "command-registry", "appServices.ts");

const SERVICE_FACTORIES = [
  "commandCache.createCommandCache",
  "commandPresentation.createCommandPresentation",
  "notificationsModule.createNotificationRuntime",
  "playerCountSnapshots.createPlayerCountSnapshotService",
  "createPersonalPriceAlertRuntime",
  "createReviewTrendSnapshotService",
  "createReportRepository",
  "slashCommandDefinitions.createSlashCommandDefinitions"
];

test("fiecare grup de servicii primeste felia lui declarata, nu obiectul acumulat", () => {
  const composed = callsWithin(services, "createServiceGroups");
  const prices = callsWithin(services, "createPriceServices");
  const wholeObject: string[] = [];
  for (const factory of [...SERVICE_FACTORIES, "createDealPriceHistoryService"]) {
    const call = [...composed, ...prices].find(entry => entry.callee === factory);
    assert.ok(call, `${factory} se apeleaza la compunerea serviciilor`);
    if (!call?.args.some(argument => argument.startsWith("pickDeclaredKeys("))) wholeObject.push(factory);
  }
  assert.deepEqual(
    wholeObject,
    [],
    "un factory care primeste tot contextul acumulat poate ajunge maine la orice serviciu adaugat inaintea lui, fara ca " +
      `nimeni sa observe; felia declarata face dependinta vizibila si verificata la compilare: ${wholeObject.join(", ")}`
  );
});
