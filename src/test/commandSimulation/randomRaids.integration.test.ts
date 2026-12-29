import test from "node:test";
import assert from "node:assert/strict";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { runRandomRaids } from "./randomRaids.js";

const SEED = Number(process.env.RANDOM_RAIDS_SEED || 1);
const RAIDS = Number(process.env.RANDOM_RAIDS_COUNT || 5);
const ready = mongoIsReachable(`discord-patch-bot-itest-random-raids-${SEED}`);
let simulation: CommandSimulation | undefined;

test(`raiduri la intamplare: serverul revine cum era si doar atacatorii sunt sanctionati (samanta ${SEED}, ${RAIDS} raiduri)`, async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  simulation = await startCommandSimulation("working", { withProtections: true });
  assert.deepEqual(await runRandomRaids(simulation, { seed: SEED, raids: RAIDS }), []);
});

test.after(async () => { await simulation?.close(); });
