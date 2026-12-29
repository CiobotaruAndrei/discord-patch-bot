import test from "node:test";
import assert from "node:assert/strict";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation, type SimulatedRun } from "./commandSimulation.js";
import { runEveryCommand } from "./everyCommandRun.js";

const ready = mongoIsReachable("discord-patch-bot-itest-every-command");
const everything = (run: SimulatedRun): string[] => [...run.problems, ...run.logged, ...(run.failure === null ? [] : [`comanda a raportat o eroare: ${run.failure}`])];
let simulation: CommandSimulation | undefined;

test("fiecare comanda, rulata cu discord.js si MongoDB reale, raspunde corect in engleza si romana", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  simulation = await startCommandSimulation();
  assert.ok(simulation.commands.length > 100);
  assert.deepEqual(await runEveryCommand(simulation, { language: "en", allOptions: false }, everything), []);
  assert.deepEqual(await runEveryCommand(simulation, { language: "en", allOptions: true }, everything), []);
  assert.deepEqual(await runEveryCommand(simulation, { language: "ro", allOptions: true }, everything), []);
  assert.deepEqual(await runEveryCommand(simulation, { language: "ro", allOptions: true, privately: true }, everything), []);
});

test.after(async () => { await simulation?.close(); });
