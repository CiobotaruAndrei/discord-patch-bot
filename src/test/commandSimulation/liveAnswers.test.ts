import assert from "node:assert/strict";
import test from "node:test";

import { LIVE_QUESTIONS, questionLabel, wrongAnswer, type LiveRun } from "./liveAnswers.js";

const run = (texts: string[], rest: Partial<LiveRun> = {}): LiveRun => ({ texts, refusal: null, failure: null, problems: [], ...rest });
const reviews = { command: "review-trend game", shows: [/Marvel Rivals/], leastNumber: { near: /din ([\d.,]+) review/, atLeast: 100_000 } };

test("un raspuns corect trece, iar unul despre alt joc este prins", () => {
  assert.equal(wrongAnswer(reviews, run(["Marvel Rivals", "75% pozitiv din 433.902 review-uri"])), null);
  assert.match(wrongAnswer(reviews, run(["Marvel Snap", "75% pozitiv din 433902 review-uri"])) ?? "", /lipseste \/Marvel Rivals\//);
});

test("numarul prea mic sau lipsa este prins", () => {
  assert.match(wrongAnswer(reviews, run(["Marvel Rivals", "0% din 304 review-uri"])) ?? "", /cel putin 100000, am primit 304/);
  assert.match(wrongAnswer(reviews, run(["Marvel Rivals"])) ?? "", /niciun numar/);
});

test("erorile, valorile stricate si problemele Discord sunt prinse; un refuz asteptat trece", () => {
  const refused = { command: "price-check", shows: [/nu am gasit/] };
  assert.equal(wrongAnswer(refused, run([], { refusal: "nu am gasit jocul" })), null);
  assert.match(wrongAnswer(refused, run(["nu am gasit"], { failure: "503" })) ?? "", /a esuat: 503/);
  assert.match(wrongAnswer(refused, run(["nu am gasit"], { problems: ["embed gol"] })) ?? "", /embed gol/);
  assert.match(wrongAnswer(refused, run(["nu am gasit undefined"])) ?? "", /valoare stricata/);
});

test("fiecare intrebare pusa surselor reale este diferita si verifica ceva", () => {
  assert.equal(new Set(LIVE_QUESTIONS.map(questionLabel)).size, LIVE_QUESTIONS.length);
  assert.ok(LIVE_QUESTIONS.every(question => question.shows.length > 0));
});
