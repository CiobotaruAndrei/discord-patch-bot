import test from "node:test";
import assert from "node:assert/strict";

import mongoose from "mongoose";
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from "discord.js";
import { testMongoModels } from "../mongoModelsTestKit.js";
import { createOutboxRuntime } from "../../features/notification-outbox/notificationOutbox.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

let connected = false;
const ready = (async () => {
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-storedpayload" });
    connected = true;
  } catch {
    connected = false;
  }
})();

test("real Mongo: embedurile si butoanele discord.js ies din coada in forma pe care o primeste Discord", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil (porneste un Mongo si seteaza MONGO_URI)"); return; }
  const { NotificationOutboxModel, NotificationOutboxSentModel } = testMongoModels();
  const guildId = `stored-${Date.now()}`;
  const runtime = createOutboxRuntime({ NotificationOutboxModel, NotificationOutboxSentModel, withMongoRetry: fn => fn(), logger: () => undefined });
  const embed = new EmbedBuilder().setTitle("Patch 1.2").setFooter({ text: "Dead by Daylight" });
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setLabel("Deschide").setStyle(ButtonStyle.Link).setURL("https://example.com/patch"));
  const payload: Record<string, unknown> = { embeds: [embed], components: [row] };
  try {
    await runtime.enqueueOutbox({ guildId, channelId: "c1", kind: "update", payload });
    const stored = await NotificationOutboxModel.findOne({ guildId }).lean();
    assert.deepEqual(stored?.payload, {
      embeds: [{ title: "Patch 1.2", footer: { text: "Dead by Daylight" } }],
      components: [{ type: 1, components: [{ type: 2, style: 5, label: "Deschide", url: "https://example.com/patch" }] }]
    });
  } finally {
    await NotificationOutboxModel.deleteMany({ guildId });
  }
});

test("real Mongo: inchide conexiunea de test", async () => {
  await ready;
  if (connected) await mongoose.disconnect();
});
