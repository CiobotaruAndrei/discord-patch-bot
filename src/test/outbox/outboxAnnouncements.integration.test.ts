import { test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { testMongoModels } from "../mongoModelsTestKit.js";
import { createOutboxRuntime } from "../../features/notification-outbox/notificationOutbox.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";
const { NotificationOutboxModel, NotificationOutboxSentModel } = testMongoModels();
const connected = mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-announcements" })
  .then(() => NotificationOutboxModel.syncIndexes())
  .then(() => true, () => false);

function runtime() {
  return createOutboxRuntime({ NotificationOutboxModel, NotificationOutboxSentModel, withMongoRetry: work => work(), logger: () => undefined });
}

const job = (guildId: string, title: string, announces?: string[]) => ({
  guildId, channelId: "canal", kind: "update" as const, payload: { embeds: [{ title }] }, announces
});

test("real Mongo: aceeasi noutate intra o singura data in coada, chiar daca doua verificari o pun deodata", async t => {
  if (!await connected) { t.skip("MongoDB indisponibil"); return; }
  const first = runtime();
  const second = runtime();
  await NotificationOutboxModel.deleteMany({});
  await Promise.all([first.enqueueOutbox(job("g1", "text", ["update:cs2:u1"])), second.enqueueOutbox(job("g1", "text schimbat", ["update:cs2:u1"]))]);
  assert.equal(await NotificationOutboxModel.countDocuments({}), 1);
  assert.deepEqual(await first.queuedAnnouncements("g1", ["update:cs2:u1", "update:cs2:u2"]), new Set(["update:cs2:u1"]));
  assert.deepEqual(await first.queuedAnnouncements("g2", ["update:cs2:u1"]), new Set(), "alt server o primeste separat");
});

test("real Mongo: un mesaj cu o noutate deja in coada si una noua nu o ascunde pe cea noua", async t => {
  if (!await connected) { t.skip("MongoDB indisponibil"); return; }
  await NotificationOutboxModel.deleteMany({});
  const outbox = runtime();
  await outbox.enqueueOutbox(job("g1", "prima", ["update:cs2:u1"]));
  await assert.rejects(outbox.enqueueOutbox(job("g1", "ambele", ["update:cs2:u1", "update:cs2:u2"])), { code: 11000 });
  await NotificationOutboxModel.updateMany({}, { $set: { status: "delivered" } });
  assert.equal((await outbox.queuedAnnouncements("g1", ["update:cs2:u1"])).size, 1, "si dupa livrare se stie ca a fost anuntata");
});

test("real Mongo: mesajele fara noutati anuntate nu se incurca intre ele", async t => {
  if (!await connected) { t.skip("MongoDB indisponibil"); return; }
  await NotificationOutboxModel.deleteMany({});
  const outbox = runtime();
  await outbox.enqueueOutbox(job("g1", "unu"));
  await outbox.enqueueOutbox(job("g1", "doi"));
  assert.equal(await NotificationOutboxModel.countDocuments({}), 2);
});

test("real Mongo: inchide conexiunea de test", async () => {
  if (await connected) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
