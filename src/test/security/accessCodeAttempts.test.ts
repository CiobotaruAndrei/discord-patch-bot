import test from "node:test";
import assert from "node:assert/strict";

import { createAccessCodeAttempts } from "../../features/admin-access/accessCodeAttempts.js";
import { itemAt } from "../itemAt.js";

const MINUTE_MS = 60_000;

function attemptsAt(start = 0) {
  let clock = start;
  return { attempts: createAccessCodeAttempts(() => clock), advance: (ms: number) => { clock += ms; } };
}

function fail(attempts: ReturnType<typeof createAccessCodeAttempts>, userId: string, times: number) {
  return Array.from({ length: times }, () => attempts.recordFailure(userId));
}

test("al cincilea cod gresit blocheaza utilizatorul si anunta o singura data", () => {
  const { attempts } = attemptsAt();
  const outcomes = fail(attempts, "u1", 6);
  assert.deepEqual(outcomes.map(outcome => outcome.justLocked), [false, false, false, false, true, false]);
  assert.equal(itemAt(outcomes, 4).count, 5);
  assert.equal(attempts.isLocked("u1"), true);
  assert.equal(attempts.isLocked("u2"), false);
});

test("blocarea trece dupa 15 minute, iar greselile rare nu se aduna", () => {
  const { attempts, advance } = attemptsAt();
  fail(attempts, "u1", 5);
  advance(15 * MINUTE_MS + 1);
  assert.equal(attempts.isLocked("u1"), false);
  fail(attempts, "u2", 4);
  advance(11 * MINUTE_MS);
  assert.equal(attempts.recordFailure("u2").count, 1);
});

test("codul corect sterge greselile dinainte", () => {
  const { attempts } = attemptsAt();
  fail(attempts, "u1", 4);
  attempts.clear("u1");
  assert.equal(attempts.recordFailure("u1").count, 1);
});

test("lista ramane marginita: la plafon ies cele mai vechi greseli", () => {
  const { attempts } = attemptsAt();
  for (let index = 0; index < 1_000; index += 1) attempts.recordFailure(`u${index}`);
  attempts.recordFailure("nou");
  assert.equal(attempts.recordFailure("u0").count, 1, "cea mai veche a fost scoasa");
  assert.equal(attempts.recordFailure("u999").count, 2, "cele recente raman");
});
