import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { m27_dropYoutubePendingDestinations } from "../../infra/mongo/migrations/m27_dropYoutubePendingDestinations.js";
import type { MigrationDocument } from "../../infra/mongo/migrations/migrationTypes.js";
import { testMongoModels } from "../mongoModelsTestKit.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

test("real Mongo: destinatiile YouTube ramase in marcaje dispar, iar marcajele raman", async t => {
  const connection = mongoose.createConnection(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-youtube-pending" });
  if (!(await connection.asPromise().then(() => true, () => false))) { t.skip("MongoDB indisponibil"); return; }
  const collection = (name: string) => connection.collection<MigrationDocument>(name);
  const seen = collection(testMongoModels().GuildSeenYoutubeModel.collection.name);
  try {
    await connection.dropDatabase();
    await seen.insertMany([{ _id: "v1", videoId: "v1", pendingDestinationIds: ["canal"] }, { _id: "v2", videoId: "v2" }]);
    await m27_dropYoutubePendingDestinations.up({ collection });
    await m27_dropYoutubePendingDestinations.up({ collection });
    assert.deepEqual(await seen.find({}).toArray(), [{ _id: "v1", videoId: "v1" }, { _id: "v2", videoId: "v2" }]);
  } finally {
    await connection.dropDatabase();
    await connection.close();
  }
});
