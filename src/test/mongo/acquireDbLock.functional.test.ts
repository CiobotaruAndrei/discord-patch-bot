import { recordOf } from "../../shared/unknownValues.js";
import { requiredDate, requiredText } from "../requiredValues.js";
import test from "node:test";
import assert from "node:assert/strict";

import { createLocks } from "../../infra/mongo/locks.js";
import { createMongoRetry } from "../../infra/mongo/mongoRetry.js";


function makeLocksContext(opts: {
  findOneAndUpdateBehavior: "ok" | "throw-duplicate" | "throw-other";
  ownerTokenInDoc?: string;
}) {
  const findCalls: Array<{ filter: unknown; update: unknown }> = [];
  const logs: Array<{ level: string; context: string; msg: string }> = [];

  const JobLockModel = {
    async findOneAndUpdate(filter: Record<string, unknown>, update: Record<string, unknown>) {
      findCalls.push({ filter, update });
      if (opts.findOneAndUpdateBehavior === "throw-duplicate") {
        const err = Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
        throw err;
      }
      if (opts.findOneAndUpdateBehavior === "throw-other") {
        const err = Object.assign(new Error("MongoServerError: write concern timeout"), { code: 64 });
        throw err;
      }
      const setUpd = recordOf(update.$set);
      return {
        _id: requiredText(filter._id),
        lockedUntil: requiredDate(setUpd.lockedUntil),
        ownerToken: opts.ownerTokenInDoc ?? requiredText(setUpd.ownerToken)
      };
    },
    async deleteOne() { return { deletedCount: 1 }; },
    async updateOne() { return { matchedCount: 1, modifiedCount: 1 }; }
  };

  const runtime = createLocks({
    crypto: { randomUUID: () => "test-token-fixed" },
    JobLockModel,
    withMongoRetry: fn => fn(),
    logger: (level: string, context: string, msg: string) => { logs.push({ level, context, msg }); }
  });
  return {
    acquireDbLock: runtime.acquireDbLock,
    activeLocks: runtime.activeLocks,
    findCalls, logs
  };
}

test("acquireDbLock returns token on successful upsert", async () => {
  const { acquireDbLock, activeLocks } = makeLocksContext({ findOneAndUpdateBehavior: "ok" });
  const token = await acquireDbLock("cron_main", 60_000);
  assert.equal(token, "test-token-fixed");
  assert.equal(activeLocks.get("cron_main"), "test-token-fixed");
});

test("acquireDbLock returns null on E11000 duplicate-key (legitimate race)", async () => {

  const { acquireDbLock, activeLocks } = makeLocksContext({ findOneAndUpdateBehavior: "throw-duplicate" });
  const token = await acquireDbLock("cron_main", 60_000);
  assert.equal(token, null, "E11000 trebuie sa returneze null, fara sa arunce");
  assert.equal(activeLocks.has("cron_main"), false, "nu populam activeLocks daca n-am castigat lock-ul");
});

test("acquireDbLock RETHROWS non-E11000 errors instead of swallowing them as 'race'", async () => {
  const { acquireDbLock } = makeLocksContext({ findOneAndUpdateBehavior: "throw-other" });
  await assert.rejects(
    () => acquireDbLock("cron_main", 60_000),
    /write concern timeout/,
    "non-E11000 errors trebuie sa propage, nu sa fie ascunse ca null"
  );
});

test("acquireDbLock returns null when the upserted doc has a different ownerToken (lost the race)", async () => {

  const { acquireDbLock } = makeLocksContext({
    findOneAndUpdateBehavior: "ok",
    ownerTokenInDoc: "other-instance-token"
  });
  const token = await acquireDbLock("cron_main", 60_000);
  assert.equal(token, null);
});

test("un lock luat, al carui raspuns s-a pierdut, este recunoscut la a doua incercare", async () => {
  let owner: string | null = null;
  let answersLost = 1;
  const { acquireDbLock, activeLocks } = createLocks({
    crypto: { randomUUID: () => "al-meu" },
    logger: () => undefined,
    withMongoRetry: createMongoRetry({
      mongoose: { connection: { readyState: 1, once: () => undefined, off: () => undefined } },
      logger: () => undefined,
      env: { MONGO_RETRY_ATTEMPTS: 1 }
    }).withMongoRetry,
    JobLockModel: {
      async findOneAndUpdate(filter) {
        const mine = JSON.stringify(filter).includes('"ownerToken":"al-meu"');
        if (owner && !mine) throw Object.assign(new Error("E11000 duplicate key"), { code: 11000 });
        owner = "al-meu";
        if (answersLost-- > 0) throw Object.assign(new Error("retea"), { name: "MongoNetworkError" });
        return { ownerToken: owner };
      },
      async deleteOne() { return { deletedCount: 1 }; },
      async updateOne() { return { matchedCount: 1 }; }
    }
  });
  assert.equal(await acquireDbLock("cron_dlc"), "al-meu", "altfel verificarea ramane blocata pana expira lock-ul");
  assert.equal(activeLocks.get("cron_dlc"), "al-meu");
});
