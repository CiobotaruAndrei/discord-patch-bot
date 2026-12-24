import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { testMongoModels } from "../mongoModelsTestKit.js";
import { MAX_CONFIG_BACKUPS } from "../../features/admin-records/configBackupRepository.js";
import { saveConfigBackup } from "../configBackupTestKit.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

let connected = false;
const ready = (async () => {
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-backup-limit" });
    connected = true;
  } catch {
    connected = false;
  }
})();

test("real Mongo: salvari simultane la limita nu sterg niciun backup existent si nu depasesc 20", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildConfigBackupModel } = testMongoModels();
  await GuildConfigBackupModel.init();
  const guildId = `backup-limit-${Date.now()}`;
  const existing = Array.from({ length: MAX_CONFIG_BACKUPS - 1 }, (_, index) => `vechi-${index}`);
  await GuildConfigBackupModel.insertMany(existing.map((name, index) => ({
    guildId, name, createdBy: "u1", createdAt: new Date(Date.UTC(2025, 0, index + 1)), snapshot: { subscribed: true }
  })));

  const results = await Promise.all(Array.from({ length: 6 }, (_, index) =>
    saveConfigBackup(GuildConfigBackupModel, guildId, `nou-${index}`, "u2", { _id: guildId })));

  const stored = (await GuildConfigBackupModel.find({ guildId }).lean()).map(doc => String(doc.name));
  const accepted = results.flatMap(record => record ? [record.name] : []);
  assert.deepEqual(stored.sort(), [...existing, ...accepted].sort(), "raman toate cele vechi plus exact cele confirmate");
  assert.ok(stored.length <= MAX_CONFIG_BACKUPS);
  await GuildConfigBackupModel.deleteMany({ guildId });
});

test.after(async () => {
  await ready;
  if (connected) await mongoose.disconnect();
});
