import test from "node:test";
import assert from "node:assert/strict";

import { commandRuntimeInput } from "./commandTestInput.js";
import { assertUniqueCheckLabels } from "../../app/scheduler/cronJobRunner.js";
import { assertDistinctServiceNames } from "../../features/command-registry/distinctServiceNames.js";
import { createCommandHandlerDescriptors } from "../../features/command-registry/commandHandlerDescriptors.js";

const { createAppServices, createServiceGroups } = await import("../../features/command-registry/appServices.js");

const SUPPLIED_ONLY_BY_TESTS = ["audit-log: auditBatchIntervalMs", "audit-log: scheduleAuditBatch", "help: buildHelpEmbed"];

test("un nume de serviciu dat de doua grupuri opreste pornirea in loc sa inlocuiasca tacut primul", () => {
  assert.throws(() => assertDistinctServiceNames({ preturi: { fetchDeals: 1 }, surse: { fetchDeals: 2 } }), /fetchDeals.*preturi.*surse/);
  assert.doesNotThrow(() => assertDistinctServiceNames(createServiceGroups(commandRuntimeInput)));
});

test("fiecare serviciu cerut de o comanda chiar exista la pornire", () => {
  const supplied = new Set(Object.keys(createAppServices(commandRuntimeInput)));
  const missing = createCommandHandlerDescriptors()
    .flatMap(descriptor => descriptor.needs.map(String).filter(name => !supplied.has(name)).map(name => `${descriptor.id}: ${name}`));
  assert.deepEqual(missing.sort(), SUPPLIED_ONLY_BY_TESTS, "o dependinta optionala nefurnizata compileaza, dar comanda ramane tacut fara ea");
});

test("fiecare functie de verificare periodica ajunge in ciclul cron, cu numele ei din metrici", () => {
  const services = createAppServices(commandRuntimeInput);
  const labels = services.periodicChecks.map(check => check.label);
  const offered = Object.keys(services).filter(name => /^checkFor|^refresh.*Snapshots$/.test(name));
  assert.deepEqual([...labels].sort(), offered.sort(), "un modul nou ofera o verificare care nu este rulata de cron");
  assert.doesNotThrow(() => assertUniqueCheckLabels(services.periodicChecks));
  assert.deepEqual(services.periodicChecks.filter(check => check.minIntervalMs).map(check => check.label), ["checkForDlcs", "checkForFutureReleases", "refreshReviewTrendSnapshots"]);
  assert.deepEqual(services.periodicChecks.filter(check => check.queues === "reads").map(check => check.label), ["checkForDailyDigests", "checkForPersonalPriceAlerts"]);
});
