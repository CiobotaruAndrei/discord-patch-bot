import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { m28_dropPurchaseOnlyReviewHistory } from "../../infra/mongo/migrations/m28_dropPurchaseOnlyReviewHistory.js";
import type { MigrationDocument } from "../../infra/mongo/migrations/migrationTypes.js";
import { testMongoModels } from "../mongoModelsTestKit.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

test("real Mongo: istoricul numarat doar din cumparatori dispare, iar celelalte colectii raman", async t => {
  const connection = mongoose.createConnection(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-review-history" });
  if (!(await connection.asPromise().then(() => true, () => false))) { t.skip("MongoDB indisponibil"); return; }
  const collection = (name: string) => connection.collection<MigrationDocument>(name);
  const reviews = collection(testMongoModels().ReviewTrendSnapshotModel.collection.name);
  const guilds = collection("guilds");
  try {
    await connection.dropDatabase();
    await reviews.insertOne({ _id: "2357570:1", totalReviews: 304, qualityPercent: 45 });
    await guilds.insertOne({ _id: "server" });
    await m28_dropPurchaseOnlyReviewHistory.up({ collection });
    await m28_dropPurchaseOnlyReviewHistory.up({ collection });
    assert.deepEqual([await reviews.countDocuments(), await guilds.countDocuments()], [0, 1]);
  } finally {
    await connection.dropDatabase();
    await connection.close();
  }
});
