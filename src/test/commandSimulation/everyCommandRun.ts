import assert from "node:assert/strict";

import type { CommandSimulation, SimulatedCommand, SimulatedRun } from "./commandSimulation.js";
import { everydayValue } from "./optionValues.js";
import { romanianText } from "./romanianWords.js";

const RUN_LAST = /^(?:reset-config|stop |delete |remove )/;
const TURNS_ON = /^start /;
const CHOOSES = /^set /;
const CHANGES_LANGUAGE = "set language";

function turn(path: string): number {
  if (RUN_LAST.test(path)) return 3;
  if (CHOOSES.test(path)) return 0;
  return TURNS_ON.test(path) ? 1 : 2;
}

export function preparedFirst(commands: readonly SimulatedCommand[]): SimulatedCommand[] {
  return [...commands].sort((left, right) => turn(left.path) - turn(right.path));
}

interface CommandRound {
  language: "ro" | "en";
  allOptions: boolean;
  privately?: boolean;
  refusals?: Record<string, string>;
}

function inUsefulOrder(commands: readonly SimulatedCommand[]): SimulatedCommand[] {
  const others = commands.filter(command => command.path !== CHANGES_LANGUAGE);
  return [...others.filter(command => !RUN_LAST.test(command.path)), ...others.filter(command => RUN_LAST.test(command.path))];
}

export async function setLanguage(simulation: CommandSimulation, language: string): Promise<void> {
  const command = simulation.commands.find(candidate => candidate.path === CHANGES_LANGUAGE);
  assert.ok(command);
  assert.deepEqual((await simulation.run(command, () => language)).problems, []);
}

export async function runEveryCommand(
  simulation: CommandSimulation,
  { language, allOptions, privately = false, refusals = {} }: CommandRound,
  problemsOf: (run: SimulatedRun) => readonly string[]
): Promise<string[]> {
  const found: string[] = [];
  await setLanguage(simulation, language);
  for (const command of inUsefulOrder(simulation.commands)) {
    const run = await simulation.run(command, (option, resolved) =>
      allOptions || option.required ? everydayValue(command.path, option, simulation.guild, resolved) : undefined, { privately });
    if (run.refusal !== null) refusals[command.path] = run.refusal;
    found.push(...problemsOf(run).map(problem => `/${command.path}: ${problem}`));
    const untranslated = language === "en" && !privately ? romanianText(run.texts) : undefined;
    if (untranslated) found.push(`/${command.path}: text ramas in romana: ${untranslated}`);
    if (command.path === "reset-config") await setLanguage(simulation, language);
  }
  return found;
}
