import test from "node:test";
import assert from "node:assert/strict";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { setLanguage } from "./everyCommandRun.js";
import { runRandomCommands } from "./randomCommandsRun.js";

const SEED = Number(process.env.RANDOM_COMMANDS_SEED || 1);
const ACTIONS = Number(process.env.RANDOM_COMMANDS_ACTIONS || 1500);
const REQUESTS_PER_FAILURE = 17;
const ready = mongoIsReachable(`discord-patch-bot-itest-random-commands-${SEED}`);
let simulation: CommandSimulation | undefined;

test(`comenzi si butoane la intamplare, cu valori ciudate, nu gasesc nicio problema (samanta ${SEED}, ${ACTIONS} actiuni)`, async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  simulation = await startCommandSimulation();
  await setLanguage(simulation, "en");
  assert.deepEqual(await runRandomCommands(simulation, { seed: SEED, actions: ACTIONS, english: true, allowLogs: false }), []);
});

test("cu erori Discord la intamplare, fiecare comanda tot raspunde", async t => {
  if (!simulation) { t.skip("MongoDB indisponibil"); return; }
  let requests = 0;
  simulation.failRequests(path => (requests += 1) % REQUESTS_PER_FAILURE === 0 && !path.startsWith("/webhooks/")
    ? { status: 403, code: 50013, message: "Missing Permissions" } : null);
  assert.deepEqual(await runRandomCommands(simulation, { seed: SEED + 1, actions: ACTIONS, english: true, allowLogs: true }), []);
});

test.after(async () => { await simulation?.close(); });
