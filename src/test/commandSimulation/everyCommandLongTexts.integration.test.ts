import test from "node:test";
import assert from "node:assert/strict";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { runEveryCommand } from "./everyCommandRun.js";

const ready = mongoIsReachable("discord-patch-bot-itest-long-texts");
let simulation: CommandSimulation | undefined;

test("cu texte foarte lungi de la surse, fiecare raspuns incape in limitele Discord", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  simulation = await startCommandSimulation("long-texts");
  assert.deepEqual(await runEveryCommand(simulation, { language: "en", allOptions: true }, run => run.problems), []);
});

test.after(async () => { await simulation?.close(); });
