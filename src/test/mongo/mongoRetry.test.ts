import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

import { createMongoRetry } from "../../infra/mongo/mongoRetry.js";
import { itemAt } from "../itemAt.js";

function setup(retries: number, readyState = 1) {
  const connection = Object.assign(new EventEmitter<{ connected: []; error: [] }>(), { readyState });
  const logs: string[] = [];
  const runtime = createMongoRetry({
    mongoose: { connection },
    logger: (_level, _context, message) => { logs.push(message); },
    env: { MONGO_RETRY_ATTEMPTS: retries }
  });
  return { ...runtime, connection, logs };
}

function failing(times: number, error: Error) {
  let attempts = 0;
  return {
    run: async () => {
      attempts += 1;
      if (attempts <= times) throw error;
      return "gata";
    },
    attempts: () => attempts
  };
}

const networkError = () => Object.assign(new Error("retea"), { name: "MongoNetworkError" });

test("o eroare trecatoare se reincearca, iar una definitiva nu", async () => {
  const { withMongoRetry, logs } = setup(1);
  const transient = failing(1, networkError());
  assert.equal(await withMongoRetry(transient.run, { label: "proba" }), "gata");
  assert.equal(transient.attempts(), 2);
  assert.match(itemAt(logs, 0), /Retry proba/);

  const permanent = failing(1, new Error("document invalid"));
  await assert.rejects(withMongoRetry(permanent.run), /document invalid/);
  assert.equal(permanent.attempts(), 1);
});

test("doua instante isi pastreaza fiecare numarul de incercari si logul", async () => {
  const patient = setup(1);
  const strict = setup(0);
  const once = failing(1, networkError());
  assert.equal(await patient.withMongoRetry(once.run), "gata", "a doua instanta nu schimba setarile primei");
  await assert.rejects(strict.withMongoRetry(failing(1, networkError()).run), /retea/);
  assert.deepEqual([patient.logs.length, strict.logs.length], [1, 0]);
});

test("asteptarea conexiunii se incheie la conectare, la eroare sau la expirare, fara ascultatori ramasi", async () => {
  for (const [event, expected] of [["connected", true], ["error", false]] as const) {
    const { waitForMongoReady, connection } = setup(0, 2);
    const ready = waitForMongoReady(1000);
    connection.emit(event);
    assert.equal(await ready, expected, event);
    assert.equal(connection.listenerCount("connected") + connection.listenerCount("error"), 0);
  }
  assert.equal(await setup(0, 2).waitForMongoReady(5), false);
  assert.equal(await setup(0, 1).waitForMongoReady(), true);
});

test("caderea conexiunii pentru operatiile aflate la rand se reincearca la fel ca o eroare de retea", async () => {
  const cleared = failing(1, Object.assign(new Error("pool cleared"), { name: "MongoPoolClearedError" }));
  assert.equal(await setup(1).withMongoRetry(cleared.run), "gata");
  const labelled = failing(1, Object.assign(new Error("primar schimbat"), { errorLabels: ["RetryableWriteError"] }));
  assert.equal(await setup(1).withMongoRetry(labelled.run), "gata");
});

test("o scriere care nu poate fi repetata se reia doar cand serverul a refuzat-o sigur", async () => {
  const refused = failing(1, Object.assign(new Error("nu mai sunt primar"), { code: 10107 }));
  assert.equal(await setup(1).repeatOperation(refused.run, { label: "contor", repeatable: false }), "gata");
  const unanswered = failing(1, networkError());
  await assert.rejects(setup(1).repeatOperation(unanswered.run, { label: "contor", repeatable: false }), /retea/);
  assert.equal(unanswered.attempts(), 1, "contorul ar fi crescut de doua ori");
});

test("rezultatul unei scrieri repetate care nu poate fi dovedit intoarce eroarea initiala", async () => {
  const lost = failing(1, networkError());
  await assert.rejects(setup(1).repeatOperation(lost.run, { label: "marcaj", repeatable: true, confirm: () => undefined }), /retea/);
  assert.equal(lost.attempts(), 2);
});

test("o scriere fara raspuns ramane salvata si cand prima verificare a ei se pierde", async () => {
  const lost = failing(99, networkError());
  let checks = 0;
  const result = await setup(0).repeatOperation(lost.run, {
    label: "mesaj", repeatable: true,
    findApplied: async () => {
      checks += 1;
      if (checks === 1) throw networkError();
      return "salvat";
    }
  });
  assert.equal(result, "salvat", "altfel mesajul ar fi pus inca o data in coada");
  assert.equal(checks, 2);
});

test("incercarile epuizate ale colectiei nu se inmultesc in withMongoRetry", async () => {
  const { withMongoRetry, repeatOperation } = setup(1);
  const down = failing(99, networkError());
  await assert.rejects(withMongoRetry(() => repeatOperation(down.run, { label: "citire", repeatable: true })), /retea/);
  assert.equal(down.attempts(), 2);
});
