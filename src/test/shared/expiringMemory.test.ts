import test from "node:test";
import assert from "node:assert/strict";
import { createExpiringMemory } from "../../shared/expiringMemory.js";

test("expiringMemory: o valoare se citeste pana expira, inclusiv null", () => {
  let now = 0;
  const memory = createExpiringMemory<string | null>({ ttlMs: 100, maxEntries: 5, now: () => now });
  memory.set("a", "x");
  memory.set("gol", null);
  now = 99;
  assert.deepEqual([memory.get("a"), memory.get("gol"), memory.get("lipsa")], ["x", null, undefined]);
  now = 100;
  assert.equal(memory.get("a"), undefined);
  assert.equal(memory.size(), 1, "valoarea expirata iese la citire");
  memory.sweep();
  assert.equal(memory.size(), 0, "restul ies la curatare");
});

test("expiringMemory: la depasirea limitei iese cea necitita de cel mai mult timp", () => {
  const memory = createExpiringMemory<number>({ maxEntries: 2 });
  memory.set("a", 1);
  memory.set("b", 2);
  memory.get("a");
  memory.set("c", 3);
  assert.deepEqual([memory.get("a"), memory.get("b"), memory.get("c")], [1, undefined, 3]);
});

test("expiringMemory: durata schimbata se aplica valorilor noi, iar zero opreste memoria", () => {
  let now = 0;
  let ttlMs = 10;
  const memory = createExpiringMemory<number>({ ttlMs: () => ttlMs, maxEntries: 2, now: () => now });
  ttlMs = 50;
  memory.set("a", 1);
  now = 40;
  assert.equal(memory.get("a"), 1);
  ttlMs = 0;
  memory.set("a", 2);
  assert.equal(memory.get("a"), undefined, "valoarea veche nu ramane in locul celei noi");
});
