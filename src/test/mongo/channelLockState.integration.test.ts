import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { testMongoModels } from "../mongoModelsTestKit.js";
import { setLockedChannelPermissionState } from "../../features/channel-lock/lockedChannelsRepository.js";
import { describeValue } from "../../shared/plainValues.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";
const { GuildSecurityModel } = testMongoModels();

mongoose.set("updatePipeline", true);

const ready = mongoose
  .connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-channel-lock" })
  .then(() => true, () => false);

async function storedLocks(guildId: string): Promise<{ ids: string[]; states: string[] }> {
  const guild = await GuildSecurityModel.findById(guildId).lean();
  return {
    ids: (guild?.lockedChannelIds ?? []).map(String),
    states: (guild?.lockedChannelPermissions ?? []).map(entry => `${describeValue(entry.channelId)}:${describeValue(entry.sendMessages)}`)
  };
}

test("real Mongo: a doua blocare simultana pastreaza permisiunea de dinaintea primei blocari", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  await GuildSecurityModel.deleteMany({ _id: "lock-1" });

  await setLockedChannelPermissionState(GuildSecurityModel, "lock-1", "c1", "inherit", true);
  await setLockedChannelPermissionState(GuildSecurityModel, "lock-1", "c1", "deny", true);
  await setLockedChannelPermissionState(GuildSecurityModel, "lock-1", "c2", "allow", true);
  assert.deepEqual(await storedLocks("lock-1"), { ids: ["c1", "c2"], states: ["c1:inherit", "c2:allow"] });

  await setLockedChannelPermissionState(GuildSecurityModel, "lock-1", "c1", "inherit", false);
  assert.deepEqual(await storedLocks("lock-1"), { ids: ["c2"], states: ["c2:allow"] });

  await setLockedChannelPermissionState(GuildSecurityModel, "lock-1", "c1", "allow", true);
  assert.deepEqual((await storedLocks("lock-1")).states, ["c2:allow", "c1:allow"]);
});

test.after(async () => {
  if (await ready) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
