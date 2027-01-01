import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { createModerationCaseRepository, type ModerationCase } from "../../features/moderation/moderationCaseRepository.js";
import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { runOwnerCommand } from "./runOwnerCommand.js";
import { runRandomSanctions } from "./randomSanctions.js";
import { SIMULATED_IDS } from "./simulatedGuild.js";

const SEED = Number(process.env.RANDOM_SANCTIONS_SEED || 1);
const ACTIONS = Number(process.env.RANDOM_SANCTIONS_ACTIONS || 150);
const ready = mongoIsReachable(`discord-patch-bot-itest-random-sanctions-${SEED}`);
let simulation: CommandSimulation | undefined;

const plannedUnbans = (userId: string): Promise<number> => mongoose.model("ModerationCase").countDocuments({ userId, liftAt: { $ne: null } });

const casesOf = (userId: string): Promise<readonly ModerationCase[]> => createModerationCaseRepository(mongoose.model("ModerationCase")).sanctionsOf(userId, 500);

test(`sanctiunile, contestatiile si expirarile la intamplare lasa exact starea ceruta (samanta ${SEED}, ${ACTIONS} actiuni)`, async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  const running = simulation = await startCommandSimulation("working", { withProtections: true });
  await runOwnerCommand(running, "admin-alerts set", { channel: SIMULATED_IDS.channel });
  assert.deepEqual(await runRandomSanctions(running, { seed: SEED, actions: ACTIONS, trouble: "none", plannedUnbans, casesOf }), []);
});

test("cu baza de date sau Discord cazute la mijlocul comenzii, sanctiunea ramane cea veche sau cea noua, niciodata pe jumatate", async t => {
  if (!simulation) { t.skip("MongoDB indisponibil"); return; }
  assert.deepEqual(await runRandomSanctions(simulation, { seed: SEED + 1, actions: ACTIONS, trouble: "outages", plannedUnbans, casesOf }), []);
});

test("cu botul oprit brusc la mijlocul comenzii, Discord si baza de date spun acelasi lucru dupa repornire", async t => {
  if (!simulation) { t.skip("MongoDB indisponibil"); return; }
  assert.deepEqual(await runRandomSanctions(simulation, { seed: SEED + 2, actions: ACTIONS, trouble: "stops", plannedUnbans, casesOf }), []);
});

test.after(async () => { await simulation?.close(); });
