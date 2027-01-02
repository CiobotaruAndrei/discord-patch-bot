import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { readLockedChannelPermissionState } from "../../features/channel-lock/channelLockRecoveryRuntime.js";
import { listOf, recordOf, recordsIn } from "../../shared/unknownValues.js";
import { mongoIsReachable, startCommandSimulation, type CommandSimulation, type SimulatedRun } from "./commandSimulation.js";
import { preparedFirst } from "./everyCommandRun.js";
import { everydayValue } from "./optionValues.js";
import { seededRandom } from "./randomCommandsRun.js";
import { SIMULATED_IDS } from "./simulatedGuild.js";
import { createSimulatedOutages } from "./simulatedOutages.js";
import { requiredText } from "../requiredValues.js";

const SEED = Number(process.env.STOPPED_COMMANDS_SEED || 1);
const MOST_CHANGES = 8;
const LOCK_CHANGES = 12;
const SEND_MESSAGES = 1n << 11n;
const ready = mongoIsReachable(`discord-patch-bot-itest-stopped-commands-${SEED}`);
const random = seededRandom(SEED);
let simulation: CommandSimulation | undefined;

async function started(): Promise<CommandSimulation | null> {
  if (!(await ready)) return null;
  if (!simulation) {
    simulation = await startCommandSimulation("working", { acceleratedTime: true });
    createSimulatedOutages(random, simulation.failRequests);
  }
  return simulation;
}

function runEveryday(running: CommandSimulation, path: string): Promise<SimulatedRun> {
  const command = running.commands.find(candidate => candidate.path === path);
  assert.ok(command);
  return running.run(command, (option, resolved) => everydayValue(path, option, running.guild, resolved));
}

test("lock-channel si unlock-channel, oprite dupa fiecare pas, lasa lista la fel cu permisiunea de pe Discord", async t => {
  const running = await started();
  if (!running) { t.skip("MongoDB indisponibil"); return; }
  const mistakes: string[] = [];
  let stops = 0;
  for (const path of ["lock-channel", "unlock-channel"]) {
    for (let changes = 1; changes <= LOCK_CHANGES; changes += 1) {
      await runEveryday(running, path === "lock-channel" ? "unlock-channel" : "lock-channel");
      if (!(await running.stopDuring(changes, () => runEveryday(running, path)))) continue;
      stops += 1;
      await running.sweepModeration();
      const channel = running.guild.channels.find(({ id }) => id === SIMULATED_IDS.channel);
      const everyone = recordsIn(recordOf(channel).permission_overwrites).find(({ id }) => id === SIMULATED_IDS.guild);
      const blocks = (bits: unknown): { has: () => boolean } => ({ has: () => (BigInt(requiredText(bits ?? "0")) & SEND_MESSAGES) !== 0n });
      const closed = readLockedChannelPermissionState({ permissionOverwrites: { cache: { get: () => ({ allow: blocks(everyone?.allow), deny: blocks(everyone?.deny) }) } } }, SIMULATED_IDS.guild) === "deny";
      const settings = recordOf(await mongoose.connection.collection("guildSecurity").findOne({}));
      const listed = listOf(settings.lockedChannelIds).includes(SIMULATED_IDS.channel);
      if (closed !== listed) mistakes.push(`/${path} oprit dupa ${changes}: pe Discord ${closed ? "blocat" : "deschis"}, in lista ${listed ? "blocat" : "deschis"}`);
    }
  }
  assert.ok(stops > MOST_CHANGES, `doar ${stops} opriri`);
  assert.deepEqual(mistakes, []);
});

test(`fiecare comanda oprita brusc la mijloc merge din nou dupa repornire (samanta ${SEED})`, async t => {
  const running = await started();
  if (!running) { t.skip("MongoDB indisponibil"); return; }
  const mistakes: string[] = [];
  let stops = 0;
  for (const { path } of preparedFirst(running.commands)) {
    if (await running.stopDuring(1 + Math.floor(random() * MOST_CHANGES), () => runEveryday(running, path))) stops += 1;
    running.startRecording();
    await running.sweepModeration();
    const settled = [...running.logged];
    const again = await runEveryday(running, path);
    const failures = again.failure === null ? [] : [`esec: ${again.failure}`];
    mistakes.push(...[...settled, ...again.problems, ...again.logged, ...failures].map(problem => `/${path}: ${problem}`));
  }
  assert.ok(stops > running.commands.length / 4, `doar ${stops} opriri`);
  assert.deepEqual(mistakes, []);
});

test.after(async () => { await simulation?.close(); });
