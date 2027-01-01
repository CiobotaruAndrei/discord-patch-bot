import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { runOwnerCommand } from "./runOwnerCommand.js";
import { runRandomSanctions } from "./randomSanctions.js";
import { SIMULATED_IDS } from "./simulatedGuild.js";

const SEED = Number(process.env.RANDOM_SANCTIONS_SEED || 1);
const ACTIONS = Number(process.env.RANDOM_SANCTIONS_ACTIONS || 150);
const ready = mongoIsReachable(`discord-patch-bot-itest-random-sanctions-${SEED}`);
let simulation: CommandSimulation | undefined;

const plannedUnbans = (userId: string): Promise<number> => mongoose.model("ModerationCase").countDocuments({ userId, liftAt: { $ne: null } });

test(`sanctiunile, contestatiile si expirarile la intamplare lasa exact starea ceruta (samanta ${SEED}, ${ACTIONS} actiuni)`, async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  const running = simulation = await startCommandSimulation("working", { withProtections: true });
  await runOwnerCommand(running, "admin-alerts set", { channel: SIMULATED_IDS.channel });
  assert.deepEqual(await runRandomSanctions(running, { seed: SEED, actions: ACTIONS, withOutages: false, plannedUnbans }), []);
});

test("cu baza de date sau Discord cazute la mijlocul comenzii, sanctiunea ramane cea veche sau cea noua, niciodata pe jumatate", async t => {
  if (!simulation) { t.skip("MongoDB indisponibil"); return; }
  assert.deepEqual(await runRandomSanctions(simulation, { seed: SEED + 1, actions: ACTIONS, withOutages: true, plannedUnbans }), []);
});

test.after(async () => { await simulation?.close(); });
