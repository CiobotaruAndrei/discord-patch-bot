import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { recordOf } from "../../shared/unknownValues.js";

const ready = mongoIsReachable("discord-patch-bot-itest-same-moment");
let simulation: CommandSimulation | undefined;

test("pragurile anti-raid setate de doi oameni in acelasi moment raman ale amandurora", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  const sim = simulation = await startCommandSimulation();
  const command = sim.commands.find(item => item.path === "set anti-raid-thresholds");
  assert.ok(command);
  await Promise.all([
    sim.run(command, option => option.name === "mention-count" ? 7 : undefined),
    sim.run(command, option => option.name === "link-messages" ? 9 : undefined)
  ]);
  const [guild] = await mongoose.connection.collection("guildSecurity").find().toArray();
  const { mentionCount, linkMessages } = recordOf(recordOf(guild).antiRaidThresholds);
  assert.deepEqual({ mentionCount, linkMessages }, { mentionCount: 7, linkMessages: 9 });
});

test.after(async () => { await simulation?.close(); });
