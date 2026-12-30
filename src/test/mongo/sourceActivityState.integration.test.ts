import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { testMongoModels } from "../mongoModelsTestKit.js";
import { createSystemState } from "../../infra/mongo/systemState.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";
const { SystemModel } = testMongoModels();

const ready = mongoose
  .connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-source-activity" })
  .then(() => true, () => false);

test("real Mongo: ultimul raspuns si ultimul esec al fiecarei surse raman dupa repornire", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  await SystemModel.deleteMany({});
  const { saveSourceAnswer, loadSourceActivity, saveSystemTime, getSystemTimes } = createSystemState({ SystemModel });
  assert.deepEqual(await loadSourceActivity(), {});

  await saveSystemTime("all", 1234);
  await saveSourceAnswer({ source: "youtube", at: new Date(2_000), failure: null });
  await saveSourceAnswer({ source: "youtube", at: new Date(1_000), failure: null });
  await saveSourceAnswer({ source: "youtube", at: new Date(3_000), failure: "503" });
  await saveSourceAnswer({ source: "steam-dlc", at: new Date(4_000), failure: null });

  assert.deepEqual(await createSystemState({ SystemModel }).loadSourceActivity(), {
    youtube: { lastAnsweredAt: new Date(2_000), lastFailedAt: new Date(3_000), lastFailure: "503" },
    "steam-dlc": { lastAnsweredAt: new Date(4_000), lastFailedAt: null, lastFailure: "" }
  });
  assert.equal((await getSystemTimes()).all, 1234);
});

test.after(async () => {
  if (await ready) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
