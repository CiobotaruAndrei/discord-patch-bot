import test from "node:test";
import assert from "node:assert/strict";

import mongoose from "mongoose";
import { testMongoModels } from "../mongoModelsTestKit.js";
import { NOTIFICATION_KINDS, subscriptionFilterFor } from "../../shared/notificationKinds.js";
import { outboxSubscriptionFilter } from "../../features/notification-outbox/outboxRuntimeFactory.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

function buildModels() {
  return testMongoModels();
}

let connected = false;
const ready = (async () => {
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-kinds" });
    connected = true;
  } catch {
    connected = false;
  }
})();

test("real Mongo: fiecare kind din registru trece validarea schemei outbox", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil (porneste un Mongo si seteaza MONGO_URI)"); return; }
  const { NotificationOutboxModel } = buildModels();
  const guildId = `kinds-${Date.now()}`;
  await NotificationOutboxModel.deleteMany({ guildId });

  for (const kind of NOTIFICATION_KINDS) {
    await NotificationOutboxModel.create({
      guildId,
      channelId: "channel-1",
      kind,
      payload: { content: `job ${kind}` },
      dedupeKey: `${guildId}:${kind}`
    });
  }

  assert.equal(
    await NotificationOutboxModel.countDocuments({ guildId }),
    NOTIFICATION_KINDS.length,
    "un kind declarat in registru dar lipsa din enum-ul Mongo ar fi respins la scriere"
  );
  await NotificationOutboxModel.deleteMany({ guildId });
});
test("real Mongo: filtrul de abonament al unui job DLC cere canalul DLC, nu canalul de update-uri", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil (porneste un Mongo si seteaza MONGO_URI)"); return; }
  const { GuildModel } = buildModels();
  const guildId = `kinds-guild-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildModel.create({
    _id: guildId,
    subscribed: true,
    notificationChannelId: "updates-channel",
    dlcSubscribed: true,
    dlcChannelId: "dlc-channel"
  });

  const filterOf = (job: Parameters<typeof outboxSubscriptionFilter>[0]): Record<string, unknown> => outboxSubscriptionFilter(job);
  const dlcJob = { guildId, channelId: "dlc-channel", kind: "dlc" as const, payload: {} };
  const wrongChannel = { guildId, channelId: "updates-channel", kind: "dlc" as const, payload: {} };

  assert.equal(await GuildModel.countDocuments(filterOf(dlcJob)), 1);
  assert.equal(
    await GuildModel.countDocuments(filterOf(wrongChannel)),
    0,
    "inainte, un job DLC cadea pe ramura update si ar fi trecut pe canalul de update-uri"
  );

  await GuildModel.deleteMany({ _id: guildId });
});

test("real Mongo: un guild care a oprit DLC nu mai trece filtrul, chiar daca update-urile sunt pornite", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil (porneste un Mongo si seteaza MONGO_URI)"); return; }
  const { GuildModel } = buildModels();
  const guildId = `kinds-guild-off-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildModel.create({
    _id: guildId,
    subscribed: true,
    notificationChannelId: "updates-channel",
    dlcSubscribed: false,
    dlcChannelId: "dlc-channel"
  });

  const filter: Record<string, unknown> = subscriptionFilterFor({ kind: "dlc", guildId, channelId: "dlc-channel" });
  assert.equal(await GuildModel.countDocuments(filter), 0);
  await GuildModel.deleteMany({ _id: guildId });
});

test("conexiunea de test se inchide", async () => {
  await ready;
  if (connected) await mongoose.disconnect();
});
