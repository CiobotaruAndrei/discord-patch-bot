import { setTimeout as delay } from "node:timers/promises";

import { mongoIsReachable, startCommandSimulation } from "./commandSimulation.js";
import { LIVE_QUESTIONS, questionLabel, wrongAnswer, type LiveQuestion } from "./liveAnswers.js";
import { everydayValue } from "./optionValues.js";

const RETRY_AFTER_MS = 5_000;
const say = (line: string): void => { process.stdout.write(`${line}\n`); };

if (!await mongoIsReachable("discord-patch-bot-itest-live")) {
  say("::error::[canary-commands] MongoDB nu raspunde, deci comenzile nu pot fi rulate");
  process.exit(1);
}

const simulation = await startCommandSimulation("live");

async function ask(question: LiveQuestion): Promise<string | null> {
  const command = simulation.commands.find(candidate => candidate.path === question.command);
  if (!command) return "comanda nu exista";
  const run = await simulation.run(command, (option, resolved) =>
    question.options?.[option.name] ?? (option.required ? everydayValue(command.path, option, simulation.guild, resolved) : undefined));
  return wrongAnswer(question, run);
}

let wrong = 0;
for (const question of LIVE_QUESTIONS) {
  let problem = await ask(question);
  if (problem !== null) {
    await delay(RETRY_AFTER_MS);
    problem = await ask(question);
  }
  if (problem === null) say(`OK  ${questionLabel(question)}`);
  else if (question.sourceMayBlock) say(`::warning::[canary-commands] ${questionLabel(question)}: ${problem}`);
  else {
    wrong += 1;
    say(`::error::[canary-commands] ${questionLabel(question)}: ${problem}`);
  }
}
await simulation.close();
process.exit(wrong > 0 ? 1 : 0);
