import test from "node:test";
import assert from "node:assert/strict";

import { collectNotificationBatch } from "../../features/notification-cycle/notificationBatch.js";

type Candidate = { id: string };
type Options = Parameters<typeof collectNotificationBatch<Candidate, string>>[0];

const ids = (...names: string[]): Candidate[] => names.map(id => ({ id }));

function collect(overrides: Partial<Options> = {}) {
  return collectNotificationBatch<Candidate, string>({
    candidates: ids("a", "b", "c"),
    limit: 10,
    context: "TEST",
    logger: () => undefined,
    admit: async () => true,
    prepare: candidate => candidate.id,
    describe: candidate => candidate.id,
    errorMessage: String,
    ...overrides
  });
}

const failingAtB = (candidate: Candidate) => {
  if (candidate.id === "b") throw new Error("pregatire esuata");
  return candidate.id;
};

test("un candidat neadmis e sarit si nici nu se pregateste", async () => {
  const prepared: string[] = [];
  const result = await collect({
    admit: async candidate => candidate.id !== "b",
    prepare: candidate => { prepared.push(candidate.id); return candidate.id; }
  });
  assert.deepEqual(result, { batch: ["a", "c"], remaining: [] });
  assert.deepEqual(prepared, ["a", "c"]);
});

test("limita opreste adunarea si lasa restul neatins", async () => {
  assert.deepEqual(await collect({ limit: 2 }), { batch: ["a", "b"], remaining: ids("c") });
});

test("o eroare la un candidat, la admitere sau la pregatire, nu opreste ciclul", async () => {
  for (const failing of [{ prepare: failingAtB }, { admit: async (candidate: Candidate) => Boolean(failingAtB(candidate)) }]) {
    const log: string[] = [];
    const failed: string[] = [];
    const result = await collect({ ...failing, logger: (_level, _context, message) => { log.push(message); }, onTransientError: candidate => { failed.push(candidate.id); } });
    assert.deepEqual(result, { batch: ["a", "c"], remaining: [] });
    assert.deepEqual(failed, ["b"]);
    assert.deepEqual(log, ["Nu am putut pregati b"]);
  }
});

test("politica stop opreste ciclul la prima eroare si intoarce restul", async () => {
  assert.deepEqual(
    await collect({ candidates: ids("a", "b", "c", "d"), prepare: failingAtB, transientPolicy: "stop" }),
    { batch: ["a"], remaining: ids("c", "d") }
  );
});

test("sursa prin pull se consuma pana la capat, iar pregatirea asincrona e asteptata", async () => {
  const queue = ids("p1", "p2");
  const result = await collect({ candidates: undefined, pull: () => queue.shift() ?? null, prepare: async candidate => `${candidate.id}-gata` });
  assert.deepEqual(result, { batch: ["p1-gata", "p2-gata"], remaining: [] });
});
