import test from "node:test";
import assert from "node:assert/strict";

import { buildFromServices } from "../../shared/serviceComposition.js";
import { createCommandHandlerDescriptors } from "../../features/command-registry/commandHandlerDescriptors.js";
import { calls, exportedConstNames, loadModule, loadModulesUnder } from "./sourceStructureQueries.js";
import { requiredText } from "../requiredValues.js";

interface GreetingDeps {
  greeting: string;
  history?: string;
}

function greet({ greeting, history }: GreetingDeps): string {
  return [greeting, history].join(" ");
}

type AcceptsWithoutHistory = Parameters<typeof buildFromServices<GreetingDeps, { greeting: string }, string>>[1];
type NamesTheMissingService = AcceptsWithoutHistory extends { lipsescDinServicii: "history" } ? true : false;

const missingOptionalIsNamed: NamesTheMissingService = true;

const SERVICE_FACTORIES = [
  "commandCache.createCommandCache",
  "commandPresentation.createCommandPresentation",
  "notificationsModule.createNotificationRuntime",
  "playerCountSnapshots.createPlayerCountSnapshotService",
  "createDealPriceHistoryService",
  "createPersonalPriceAlertRuntime",
  "createReviewTrendSnapshotService",
  "createReportRepository",
  "slashCommandDefinitions.createSlashCommandDefinitions"
];

test("o dependinta declarata si nefurnizata opreste compilarea si este numita, chiar daca e optionala", () => {
  assert.equal(missingOptionalIsNamed, true, "cheia lipsa apare in tipul cerut");
  assert.equal(buildFromServices(greet, { greeting: "salut", history: "x", altceva: 1 }), "salut x");
});

test("grupurile de servicii si comenzile se construiesc numai prin buildFromServices", () => {
  const composed = calls(loadModule("features", "command-registry", "appServices.ts"));
  const built = composed.filter(call => call.callee === "buildFromServices").map(call => requiredText(call.args[0]));
  assert.deepEqual(SERVICE_FACTORIES.filter(factory => !built.includes(factory)), [], "un serviciu construit direct poate ramane fara o dependinta optionala, fara nicio eroare");
  assert.deepEqual(SERVICE_FACTORIES.filter(factory => composed.some(call => call.callee === factory)), []);

  const descriptors = loadModulesUnder(["features", "command-registry", "descriptors"]);
  const direct = descriptors.flatMap(query => calls(query).filter(call => call.callee.endsWith(".buildCommandHandler")).map(call => `${query.relativePath}: ${call.callee}`));
  assert.deepEqual(direct, []);
  const checked = descriptors.flatMap(query => calls(query).filter(call => call.callee === "buildFromServices"));
  assert.equal(checked.length, createCommandHandlerDescriptors().length, "fiecare comanda trece prin verificare");
});

test("dependintele unei functii stau o singura data, in tipul ei, nu si intr-o lista de chei", () => {
  const lists = loadModulesUnder(["features"]).flatMap(query => exportedConstNames(query)
    .filter(name => /_(HANDLER|RUNTIME)_KEYS$/.test(name)).map(name => `${query.relativePath}: ${name}`));
  assert.deepEqual(lists, []);
});
