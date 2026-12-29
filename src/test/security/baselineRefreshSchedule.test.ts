import test from "node:test";
import assert from "node:assert/strict";

import { createBaselineRefreshSchedule } from "../../features/anti-raid/baselineRefreshSchedule.js";

const MINUTE = 60_000;

function schedule() {
  let clock = 1_000;
  const refreshes = createBaselineRefreshSchedule(() => clock);
  return { refreshes, pass: (minutes: number) => { clock += minutes * MINUTE; }, now: () => clock };
}

test("starea de referinta se reimprospateaza dupa cinci minute fara schimbari", () => {
  const { refreshes, pass, now } = schedule();
  assert.equal(refreshes.due("g1"), false);
  pass(4);
  refreshes.changed("g1");
  pass(4);
  assert.equal(refreshes.due("g1"), false, "o schimbare noua reia asteptarea");
  pass(1);
  assert.equal(refreshes.due("g1"), true);
  refreshes.refreshed("g1", now());
  pass(60);
  assert.equal(refreshes.due("g1"), false);
  pass(300);
  assert.equal(refreshes.due("g1"), true, "fara schimbari, o data la sase ore");
});

test("o schimbare facuta cat timp se citea serverul cere o reimprospatare noua", () => {
  const { refreshes, pass, now } = schedule();
  refreshes.changed("g1");
  pass(5);
  const startedAt = now();
  pass(1);
  refreshes.changed("g1");
  refreshes.refreshed("g1", startedAt);
  pass(5);
  assert.equal(refreshes.due("g1"), true);
});

test("un server parasit este uitat", () => {
  const { refreshes, pass } = schedule();
  refreshes.changed("g1");
  pass(5);
  refreshes.forgetServersOutside(["g2"]);
  assert.equal(refreshes.due("g1"), false);
});
