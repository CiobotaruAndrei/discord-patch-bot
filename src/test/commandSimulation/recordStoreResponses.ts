import fs from "node:fs";

import { recordNetwork } from "./recordedNetwork.js";
import { RECORDING_FILE } from "./recordedResponses.js";

const say = (line: string): void => { process.stdout.write(`${line}\n`); };
const recordedAt = new Date().toISOString();
const responses = recordNetwork();

const { mongoIsReachable, startCommandSimulation } = await import("./commandSimulation.js");
const { askQuestion } = await import("./askQuestion.js");
const { LIVE_QUESTIONS, questionLabel } = await import("./liveAnswers.js");

if (!await mongoIsReachable("discord-patch-bot-itest-record")) {
  say("MongoDB nu raspunde, deci comenzile nu pot fi rulate");
  process.exit(1);
}
const simulation = await startCommandSimulation("live");
const wrong: string[] = [];
for (const question of LIVE_QUESTIONS) {
  const problem = await askQuestion(simulation, question);
  if (problem !== null) wrong.push(`${questionLabel(question)}: ${problem}`);
}
await simulation.close();
if (wrong.length > 0) {
  say(`Inregistrarea veche ramane, fiindca magazinele au raspuns gresit:\n${wrong.join("\n")}`);
  process.exit(1);
}
const sorted = Object.fromEntries([...responses].sort(([left], [right]) => left.localeCompare(right)));
fs.writeFileSync(RECORDING_FILE, `${JSON.stringify({ recordedAt, responses: sorted }, null, 1)}\n`);
say(`${responses.size} de raspunsuri scrise in ${RECORDING_FILE}`);
process.exit(0);
