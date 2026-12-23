import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { m23_seedCorrectedMarvelDlc } from "../../infra/mongo/migrations/m23_seedCorrectedMarvelDlc.js";
import type { MigrationDocument } from "../../infra/mongo/migrations/migrationTypes.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

test("real Mongo: DLC-urile Marvel Rivals existente sunt marcate vazute o singura data, doar pe serverele abonate", async t => {
  const connection = mongoose.createConnection(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-marvel-dlc" });
  if (!(await connection.asPromise().then(() => true, () => false))) { t.skip("MongoDB indisponibil"); return; }
  try {
    const guilds = connection.collection<MigrationDocument>("guilds");
    const seen = connection.collection("guildSeenDlc");
    await guilds.deleteMany({});
    await seen.deleteMany({});
    await guilds.insertMany([{ _id: "abonat", dlcSubscribed: true }, { _id: "neabonat", dlcSubscribed: false }]);
    const db = { collection: (name: string) => connection.collection<MigrationDocument>(name) };
    await m23_seedCorrectedMarvelDlc.up(db);
    await m23_seedCorrectedMarvelDlc.up(db);
    const rows = await seen.find({}).sort({ dlcKey: 1 }).toArray();
    assert.deepEqual(rows.map(row => [row.guildId, row.gameKey, row.dlcKey]), [
      ["abonat", "marvel", "4406010"],
      ["abonat", "marvel", "5554080"]
    ]);
  } finally {
    await connection.dropDatabase();
    await connection.close();
  }
});
