import test from "node:test";
import assert from "node:assert/strict";

import { mongoIsReachable, startCommandSimulation, type CommandSimulation, type SimulatedRun } from "./commandSimulation.js";
import { runEveryCommand } from "./everyCommandRun.js";

const ready = mongoIsReachable("discord-patch-bot-itest-every-command");
const everything = (run: SimulatedRun): string[] => [...run.problems, ...run.logged, ...(run.failure === null ? [] : [`comanda a raportat o eroare: ${run.failure}`])];
const WITHOUT_YOUTUBE_CHANNEL = ["youtube add channel-route", "youtube notify on", "youtube remove channel-route"];
let simulation: CommandSimulation | undefined;

test("fiecare comanda, rulata cu discord.js si MongoDB reale, raspunde corect in engleza si romana", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  simulation = await startCommandSimulation();
  assert.ok(simulation.commands.length > 100);
  const everyRound: Record<string, string>[] = [];
  for (const round of [
    { language: "en", allOptions: false },
    { language: "en", allOptions: true },
    { language: "ro", allOptions: true },
    { language: "ro", allOptions: true, privately: true }
  ] as const) {
    const refusals: Record<string, string> = {};
    assert.deepEqual(await runEveryCommand(simulation, { ...round, refusals }, everything), []);
    everyRound.push(refusals);
  }
  assert.deepEqual(everyRound.map(refusals => Object.keys(refusals).sort()), [
    ["lock-channel", "set anti-raid-thresholds", "unlock-channel", "warn add", ...WITHOUT_YOUTUBE_CHANNEL],
    WITHOUT_YOUTUBE_CHANNEL,
    WITHOUT_YOUTUBE_CHANNEL,
    []
  ], "o comanda data corect nu are voie sa fie refuzata");
});

test.after(async () => { await simulation?.close(); });
