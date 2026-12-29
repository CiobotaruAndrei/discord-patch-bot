import test from "node:test";
import assert from "node:assert/strict";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { runRandomStructureChanges } from "./randomStructureChanges.js";

const SEED = Number(process.env.RANDOM_CHANGES_SEED || 1);
const ACTIONS = Number(process.env.RANDOM_CHANGES_ACTIONS || 120);
const ready = mongoIsReachable(`discord-patch-bot-itest-random-changes-${SEED}`);
let simulation: CommandSimulation | undefined;

test(`schimbari de server la intamplare: nimeni nevinovat nu e sanctionat si nimic interzis nu ramane (samanta ${SEED}, ${ACTIONS} actiuni)`, async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  simulation = await startCommandSimulation("working", { withProtections: true });
  assert.deepEqual(await runRandomStructureChanges(simulation, { seed: SEED, actions: ACTIONS }), []);
});

test.after(async () => { await simulation?.close(); });
