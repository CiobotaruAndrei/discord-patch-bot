import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { m24_dropSettingsWithoutCommand } from "../../infra/mongo/migrations/m24_dropSettingsWithoutCommand.js";
import type { MigrationDocument } from "../../infra/mongo/migrations/migrationTypes.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

test("real Mongo: setarile fara comanda dispar din toate colectiile, iar restul documentului ramane", async t => {
  const connection = mongoose.createConnection(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-retired-settings" });
  if (!(await connection.asPromise().then(() => true, () => false))) { t.skip("MongoDB indisponibil"); return; }
  const collection = (name: string) => connection.collection<MigrationDocument>(name);
  try {
    await connection.dropDatabase();
    await m24_dropSettingsWithoutCommand.up({ collection });

    await collection("guilds").insertOne({ _id: "g1", outboxRecoveryVerify: true, purgeAmount: 20, currency: "EUR" });
    await collection("guilds").createIndex({ outboxRecoveryVerify: 1 });
    await collection("guildSecurity").insertOne({ _id: "g1", purgeAmount: 30, threatProtectionEnabled: true });
    await collection("notificationOutbox").insertOne({ _id: "j1", recoveryVerify: true, status: "queued" });
    await collection("guildConfigBackups").insertOne({ _id: "b1", snapshot: { outboxRecoveryVerify: true, currency: "RON" } });

    await m24_dropSettingsWithoutCommand.up({ collection });
    await m24_dropSettingsWithoutCommand.up({ collection });

    const stored = async (name: string) => collection(name).find({}).toArray();
    assert.deepEqual(await stored("guilds"), [{ _id: "g1", currency: "EUR" }]);
    assert.deepEqual(await stored("guildSecurity"), [{ _id: "g1", threatProtectionEnabled: true }]);
    assert.deepEqual(await stored("notificationOutbox"), [{ _id: "j1", status: "queued" }]);
    assert.deepEqual(await stored("guildConfigBackups"), [{ _id: "b1", snapshot: { currency: "RON" } }]);
    assert.deepEqual((await collection("guilds").indexes()).map(index => index.name), ["_id_"]);
  } finally {
    await connection.dropDatabase();
    await connection.close();
  }
});
