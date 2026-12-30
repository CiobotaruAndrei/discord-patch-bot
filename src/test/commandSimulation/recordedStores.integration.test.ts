import test from "node:test";
import assert from "node:assert/strict";

import { askQuestion } from "./askQuestion.js";
import { mongoIsReachable, startCommandSimulation, type CommandSimulation } from "./commandSimulation.js";
import { LIVE_QUESTIONS, questionLabel } from "./liveAnswers.js";
import { answerFromRecording } from "./recordedNetwork.js";

const ready = mongoIsReachable("discord-patch-bot-itest-recorded-stores");
let simulation: CommandSimulation | undefined;

test("comenzile citesc corect raspunsurile adevarate ale magazinelor, inregistrate", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  const { unknownRequests } = answerFromRecording();
  simulation = await startCommandSimulation("live");
  const wrong: string[] = [];
  for (const question of LIVE_QUESTIONS) {
    const problem = await askQuestion(simulation, question);
    if (problem !== null) wrong.push(`${questionLabel(question)}: ${problem}`);
  }
  assert.deepEqual(wrong, [], `cereri neinregistrate: ${unknownRequests.join(", ") || "niciuna"}`);
  assert.deepEqual(unknownRequests, [], "o cerere noua catre magazine se inregistreaza cu `npm run record:stores`");
});

test.after(async () => { await simulation?.close(); });
