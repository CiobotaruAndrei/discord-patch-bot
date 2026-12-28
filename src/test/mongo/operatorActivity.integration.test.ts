import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createOperatorActivityStore } from "../../infra/mongo/operatorActivityStore.js";
import { testMongoModels } from "../mongoModelsTestKit.js";

const uri = process.env.MONGO_TEST_URI || "mongodb://127.0.0.1:27017";

test("contoarele raportului saptamanal se aduna in baza de date reala, iar raportul se revendica o singura data", async t => {
  try {
    await mongoose.connect(uri, { dbName: `itest-raport-${process.pid}-${Date.now()}`, serverSelectionTimeoutMS: 1500, autoIndex: false });
  } catch {
    t.skip("MongoDB local indisponibil");
    return;
  }
  try {
    const failures: string[] = [];
    const store = createOperatorActivityStore(
      { OperatorActivityModel: testMongoModels().OperatorActivityModel, logger: (_level, _context, message) => { failures.push(message); } },
      () => new Date("2026-12-23T10:00:00Z")
    );
    const week = "2026-12-21";
    const command = { kind: "command", name: "ping", title: "/ping" } as const;
    await Promise.all([store.record(command), store.record(command), store.record({ ...command, counts: "failures" })]);
    await store.record({ kind: "problem", name: "cron:fatal", title: "Cron a esuat" });
    await store.recordServers(4);
    await store.recordServers(5);

    assert.deepEqual(failures, []);
    assert.deepEqual((await store.entriesOf(week)).sort((left, right) => left.kind.localeCompare(right.kind)), [
      { kind: "command", title: "/ping", count: 2, failures: 1 },
      { kind: "problem", title: "Cron a esuat", count: 1, failures: 0 }
    ]);
    assert.equal(await store.serversIn(week), 5);
    assert.equal(await store.serversIn("2026-12-14"), null);
    assert.deepEqual([await store.claimReport(week), await store.claimReport(week)], [true, false]);
    await store.releaseReport(week);
    assert.equal(await store.claimReport(week), true);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
