import test from "node:test";
import assert from "node:assert/strict";

import { createKeyedSerial } from "../../shared/keyedSerial.js";

const tick = () => new Promise(resolve => setImmediate(resolve));

test("aceeasi cheie ruleaza pe rand, chei diferite ruleaza in paralel", async () => {
  const inOrder = createKeyedSerial();
  const log: string[] = [];
  const task = (name: string) => async () => {
    log.push(`start ${name}`);
    await tick();
    log.push(`gata ${name}`);
    return name;
  };

  const results = await Promise.all([inOrder("a", task("a1")), inOrder("a", task("a2")), inOrder("b", task("b1"))]);

  assert.deepEqual(results, ["a1", "a2", "b1"]);
  assert.ok(log.indexOf("start a2") > log.indexOf("gata a1"));
  assert.ok(log.indexOf("start b1") < log.indexOf("gata a1"));
});

test("o eroare ajunge la apelantul ei si nu blocheaza urmatorul", async () => {
  const inOrder = createKeyedSerial();

  const failed = inOrder("a", async () => { throw new Error("cazut"); });
  const next = inOrder("a", async () => "merge");

  await assert.rejects(failed, /cazut/);
  assert.equal(await next, "merge");
});
