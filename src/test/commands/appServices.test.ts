import test from "node:test";
import assert from "node:assert/strict";

import { commandRuntimeInput } from "./commandTestInput.js";
import { assertUniqueCheckLabels } from "../../app/scheduler/cronJobRunner.js";
import { assertDistinctServiceNames } from "../../features/command-registry/distinctServiceNames.js";

const { createAppServices, createServiceGroups } = await import("../../features/command-registry/appServices.js");

test("un nume de serviciu dat de doua grupuri opreste pornirea in loc sa inlocuiasca tacut primul", () => {
  assert.throws(() => assertDistinctServiceNames({ preturi: { fetchDeals: 1 }, surse: { fetchDeals: 2 } }), /fetchDeals.*preturi.*surse/);
  assert.doesNotThrow(() => assertDistinctServiceNames(createServiceGroups(commandRuntimeInput)));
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
