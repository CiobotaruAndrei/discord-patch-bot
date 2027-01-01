import assert from "node:assert/strict";

import type { CommandSimulation } from "./commandSimulation.js";
import { resolveChannel } from "./optionValues.js";
import { entryAt } from "../itemAt.js";

export async function runOwnerCommand(simulation: CommandSimulation, path: string, values: Readonly<Record<string, string>>): Promise<void> {
  const found = simulation.commands.find(candidate => candidate.path === path);
  assert.ok(found, path);
  const run = await simulation.run(found, (option, resolved) =>
    option.name === "canal" || option.name === "channel" ? resolveChannel(simulation.guild, resolved, entryAt(values, option.name)) : values[option.name]);
  await simulation.protections?.settled();
  assert.deepEqual([...run.problems, run.failure, run.refusal].filter(Boolean), [], path);
}
