import { noPersonalAlerts } from "../personalAlertRecipientStub.js";
import test from "node:test";
import assert from "node:assert/strict";

import mongoose from "mongoose";
import notifications from "../../features/notifications/index.js";
import { testMongoModels } from "../mongoModelsTestKit.js";
import type { TestMongoModels } from "../mongoModelsTestKit.js";
import { recordOf } from "../../shared/unknownValues.js";
import { YOUTUBE_FIELDS } from "../../shared/guildYoutubeFields.js";
import { routeGuildSliceWrites } from "../../infra/mongo/sliceRoutedGuildModel.js";
import { m15_moveYoutubeStateIntoCollection } from "../../infra/mongo/migrations/m15_moveYoutubeStateIntoCollection.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

function schemaPaths(model: object): Record<string, unknown> {
  const schema = Reflect.get(model, "schema");
  const paths = schema && typeof schema === "object" ? Reflect.get(schema, "paths") : null;
  return recordOf(paths);
}

function buildModels(): TestMongoModels {
  return testMongoModels();
}

function routed(models: TestMongoModels) {
  return routeGuildSliceWrites(models.GuildModel, [
    { domain: "youtube", fields: YOUTUBE_FIELDS, model: models.GuildYoutubeStateModel }
  ], {});
}

let connected = false;
const ready = (async () => {
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-youtube" });
    connected = true;
  } catch {
    connected = false;
  }
})();

test("schema dedicata acopera fiecare camp YouTube declarat", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildYoutubeStateModel } = buildModels();
  const paths = Object.keys(schemaPaths(GuildYoutubeStateModel));
  for (const field of YOUTUBE_FIELDS) {
    const covered = paths.includes(field) || paths.some(path => path.startsWith(`${field}.`));
    assert.ok(covered, `${field} lipseste din colectia dedicata, deci migrarea l-ar pierde`);
  }
});

test("real Mongo: o scriere YouTube ajunge doar in colectia dedicata", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildYoutubeStateModel } = buildModels();
  const guildId = `yt-write-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildYoutubeStateModel.deleteMany({ _id: guildId });

  const store = routed(buildModels());
  await store.updateOne({ _id: guildId }, { $set: { youtubeNotificationsEnabled: true, youtubeNotificationChannelId: "c1" } }, { upsert: true });

  assert.equal(await GuildYoutubeStateModel.countDocuments({ _id: guildId, youtubeNotificationsEnabled: true }), 1);
  const legacy = recordOf(await GuildModel.findOne({ _id: guildId }).lean());
  assert.equal(
    legacy.youtubeNotificationsEnabled,
    undefined,
    "colectia dedicata detine campul; o scriere in documentul vechi ar reinvia exact campurile scoase de migrarea 16"
  );

  await store.updateOne({ _id: guildId }, { $set: { youtubeMessageTemplate: "sablon" } }, { upsert: true });

  await GuildModel.deleteMany({ _id: guildId });
  await GuildYoutubeStateModel.deleteMany({ _id: guildId });
});

test("real Mongo: outbox-ul vede abonarea YouTube si joburile nu mai sunt aruncate ca dezabonate", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildYoutubeStateModel } = buildModels();
  const guildId = `yt-outbox-${Date.now()}`;
  const guildModel = routeGuildSliceWrites(
    Object.assign(GuildModel, { findOne: GuildModel.findOne.bind(GuildModel) }),
    [{ domain: "youtube", fields: YOUTUBE_FIELDS, model: GuildYoutubeStateModel }], {});
  const isStillSubscribed = notifications.createIsStillSubscribed(guildModel, noPersonalAlerts);
  const job = { guildId, channelId: "c1", kind: "youtube" as const, payload: {} };
  try {
    await guildModel.updateOne(
      { _id: guildId },
      { $set: { youtubeNotificationsEnabled: true, youtubeNotificationChannelId: "c1" } },
      { upsert: true }
    );
    assert.equal(await isStillSubscribed(job), true);
    assert.equal(await isStillSubscribed({ ...job, channelId: "alt-canal" }), false);

    await guildModel.updateOne({ _id: guildId }, { $set: { youtubeNotificationsEnabled: false } });
    assert.equal(await isStillSubscribed(job), false, "dupa oprire, jobul ramas in coada nu se mai livreaza");
  } finally {
    await GuildModel.deleteMany({ _id: guildId });
    await GuildYoutubeStateModel.deleteMany({ _id: guildId });
  }
});

test("real Mongo: findOneAndUpdate pe canale YouTube e oglindit, nu doar updateOne", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildYoutubeStateModel } = buildModels();
  const guildId = `yt-canale-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildYoutubeStateModel.deleteMany({ _id: guildId });

  const store = routed(buildModels());
  await store.findOneAndUpdate(
    { _id: guildId },
    { $addToSet: { youtubeChannels: { channelId: "UC123", channelName: "canal" } } },
    { upsert: true, returnDocument: "after" }
  );

  const dedicated = await GuildYoutubeStateModel.findOne({ _id: guildId }).lean();
  const channels = dedicated?.youtubeChannels;
  assert.ok(Array.isArray(channels) && channels.length === 1, "adaugarea unui canal trece si prin colectia dedicata");

  await GuildModel.deleteMany({ _id: guildId });
  await GuildYoutubeStateModel.deleteMany({ _id: guildId });
});

test("real Mongo: o scriere care nu atinge YouTube nu creeaza document dedicat", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildYoutubeStateModel } = buildModels();
  const guildId = `yt-skip-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildYoutubeStateModel.deleteMany({ _id: guildId });

  const store = routed(buildModels());
  await store.updateOne({ _id: guildId }, { $set: { timezone: "Europe/Bucharest" } }, { upsert: true });

  assert.equal(
    await GuildYoutubeStateModel.countDocuments({ _id: guildId }),
    0,
    "colectia YouTube nu se umple cu documente goale la orice scriere de configurare"
  );
  await GuildModel.deleteMany({ _id: guildId });
});

test("real Mongo: migrarea 15 copiaza starea YouTube in colectia dedicata", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildYoutubeStateModel } = buildModels();
  const guildId = `yt-migrate-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildYoutubeStateModel.deleteMany({ _id: guildId });
  const db = mongoose.connection.db;
  assert.ok(db, "conexiunea are o baza de date");
  const guildsRaw = db.collection<{ _id: string } & Record<string, unknown>>("guilds");
  await guildsRaw.insertOne({ _id: guildId, youtubeNotificationsEnabled: true, youtubeMessageTemplate: "vechi" });
  await m15_moveYoutubeStateIntoCollection.up(db);

  const moved = await GuildYoutubeStateModel.findOne({ _id: guildId }).lean();
  assert.equal(moved?.youtubeNotificationsEnabled, true, "starea a ajuns in colectia dedicata");
  assert.equal(moved?.youtubeMessageTemplate, "vechi", "si sablonul de mesaj");

  const legacy = recordOf(await guildsRaw.findOne({ _id: guildId }));
  assert.equal(
    legacy.youtubeNotificationsEnabled,
    true,
    "migrarea 15 copiaza fara a sterge din documentul raw (curatarea e in migrarea 16)"
  );

  await GuildModel.deleteMany({ _id: guildId });
  await GuildYoutubeStateModel.deleteMany({ _id: guildId });
});

test("conexiunea de test se inchide", async () => {
  await ready;
  if (connected) await mongoose.disconnect();
});
