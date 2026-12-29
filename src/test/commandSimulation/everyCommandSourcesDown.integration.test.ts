import test from "node:test";
import assert from "node:assert/strict";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { runEveryCommand } from "./everyCommandRun.js";
import { OUTAGE } from "./simulatedSources.js";

const ready = mongoIsReachable("discord-patch-bot-itest-sources-down");
let simulation: CommandSimulation | undefined;

test("cu toate sursele oprite, fiecare comanda tot raspunde si nu se blocheaza", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  simulation = await startCommandSimulation("down");
  assert.deepEqual(await runEveryCommand(simulation, { language: "en", allOptions: true }, run => [
    ...run.problems,
    ...run.texts.filter(text => text.includes(OUTAGE)).map(text => `cauza tehnica aratata utilizatorului: ${text}`)
  ]), []);
});

test.after(async () => { await simulation?.close(); });
