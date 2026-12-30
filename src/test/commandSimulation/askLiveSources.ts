import { setTimeout as delay } from "node:timers/promises";

import { mongoIsReachable, startCommandSimulation } from "./commandSimulation.js";
import { askQuestion } from "./askQuestion.js";
import { LIVE_QUESTIONS, questionLabel } from "./liveAnswers.js";

const RETRY_AFTER_MS = 5_000;
const say = (line: string): void => { process.stdout.write(`${line}\n`); };

if (!await mongoIsReachable("discord-patch-bot-itest-live")) {
  say("::error::[canary-commands] MongoDB nu raspunde, deci comenzile nu pot fi rulate");
  process.exit(1);
}

const simulation = await startCommandSimulation("live");

let wrong = 0;
for (const question of LIVE_QUESTIONS) {
  let problem = await askQuestion(simulation, question);
  if (problem !== null) {
    await delay(RETRY_AFTER_MS);
    problem = await askQuestion(simulation, question);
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
