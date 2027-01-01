import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import * as domain from "../../shared/domain.js";
import attachMongoModels from "../../infra/mongo/models.js";
import { createGuildSettingsEventBus } from "../../infra/mongo/guildSettingsEventBus.js";
import { guildSliceDefinitions } from "../../infra/mongo/guildSliceDefinitions.js";
import { routeGuildSliceWrites } from "../../infra/mongo/sliceRoutedGuildModel.js";
import { m21_moveFutureReleaseStateIntoCollection } from "../../infra/mongo/migrations/m21_moveFutureReleaseStateIntoCollection.js";
import { createFutureReleaseStateReader } from "../../features/future-release/futureReleaseStateReader.js";
import { FUTURE_RELEASE_FIELDS } from "../../shared/guildFutureReleaseFields.js";
import {
  canDeliverFutureRelease,
  persistFutureReleaseState,
  saveFutureReleaseGame,
  startFutureReleaseNotifications,
  stopFutureReleaseNotifications
} from "../../features/future-release/futureReleaseGamesRepository.js";
import { buildConfigSnapshot } from "../../features/config-backup/configBackupRepository.js";
import { loadConfigBackup } from "../configBackupTestKit.js";
import type { GuildSliceModel } from "../../shared/guildDomainSliceStore.js";
import { itemAt } from "../itemAt.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";
const models = attachMongoModels.buildFrom({
  mongoose,
  guildSettingsBus: createGuildSettingsEventBus(),
  SUPPORTED_CURRENCIES: domain.SUPPORTED_CURRENCIES,
  DEFAULT_CURRENCY: domain.DEFAULT_CURRENCY,
  ONE_DAY_MS: 86_400_000,
  env: {
    GUILD_AUDIT_LOG_TTL_DAYS: 180,
    GUILD_SEEN_DISCOUNT_TTL_DAYS: 60,
    NOTIFICATION_OUTBOX_SENT_TTL_HOURS: 24,
  }
});
const GuildModel = routeGuildSliceWrites(models.GuildModel, guildSliceDefinitions<GuildSliceModel>(models), {});
const reader = createFutureReleaseStateReader(models.GuildFutureReleaseModel, models.GuildModel);

mongoose.set("updatePipeline", true);

const ready = mongoose
  .connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-future-release" })
  .then(() => true, () => false);

interface SeedDocument {
  _id: string;
  [field: string]: unknown;
}

async function clean(): Promise<void> {
  await models.GuildModel.deleteMany({});
  await models.GuildFutureReleaseModel.deleteMany({});
}

test("real Mongo: starea future-release traieste doar in colectia ei, de la comanda pana la livrare", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  await clean();
  await GuildModel.updateOne({ _id: "g1" }, { $set: { currency: "RON", language: "en" } }, { upsert: true });
  await saveFutureReleaseGame(GuildModel, "g1", { gameName: "silksong", addedBy: "admin" });
  await startFutureReleaseNotifications(GuildModel, "g1", "c1", "a1");

  const subscribed = itemAt(await reader.listSubscribedGuilds(), 0);
  assert.equal(subscribed._id, "g1");
  assert.equal(subscribed.currency, "RON", "preferintele raman in documentul serverului");
  assert.equal(subscribed.language, "en", "notificarea pleaca in limba serverului");
  assert.equal(subscribed.futureReleaseGames?.[0]?.gameName, "silksong");

  const raw = itemAt(await models.GuildModel.collection.find({}).toArray(), 0);
  assert.deepEqual(FUTURE_RELEASE_FIELDS.filter(field => field in raw), []);

  const target = { guildId: "g1", activationId: "a1", channelId: "c1", gameName: "silksong" };
  assert.equal(await canDeliverFutureRelease(GuildModel, target), true);
  assert.equal(await canDeliverFutureRelease(GuildModel, { ...target, activationId: "a0" }), false);
  assert.equal(await canDeliverFutureRelease(GuildModel, { ...target, gameName: "alt joc" }), false);
  const state = { baselineDone: true, notifiedThresholdDays: [30], preorderSeen: false, observedPreorderPrice: null };
  assert.equal(await persistFutureReleaseState(GuildModel, "g1", "a1", "silksong", state, new Date()), true);

  const priced = { ...state, preorderSeen: true, observedPreorderPrice: "$59.99", preorderPrice: "$59.99", releaseDate: "$data" };
  assert.equal(await persistFutureReleaseState(GuildModel, "g1", "a1", "silksong", priced, new Date()), true);
  const stored = itemAt(await reader.listSubscribedGuilds(), 0);
  assert.equal(stored.futureReleaseGames?.[0]?.observedPreorderPrice, "$59.99", "un pret in dolari ramane text, nu nume de camp Mongo");
  assert.equal(stored.futureReleaseGames?.[0]?.preorderPrice, "$59.99");
  assert.equal(stored.futureReleaseGames?.[0]?.releaseDate, "$data");

  await stopFutureReleaseNotifications(GuildModel, "g1");
  assert.equal(await canDeliverFutureRelease(GuildModel, target), false);
  assert.deepEqual(await reader.listSubscribedGuilds(), []);
  await clean();
});

test("real Mongo: migrarea 21 muta starea, nu rescrie ce e deja mutat si se poate relua", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  await clean();
  const { db } = mongoose.connection;
  assert.ok(db);
  const addedAt = new Date("2026-01-01T00:00:00.000Z");
  await db.collection<SeedDocument>("guilds").insertMany([
    { _id: "vechi", timezone: "UTC", futureReleaseSubscribed: true, futureReleaseChannelId: "c1", futureReleaseActivationId: "a1", futureReleaseGames: [{ gameName: "silksong", addedAt }] },
    { _id: "partial", futureReleaseSubscribed: false, futureReleaseChannelId: "vechi" },
    { _id: "fara", timezone: "UTC" }
  ]);
  await db.collection<SeedDocument>("guildFutureReleaseState").insertOne({ _id: "partial", futureReleaseSubscribed: true });

  await m21_moveFutureReleaseStateIntoCollection.up(db);
  await m21_moveFutureReleaseStateIntoCollection.up(db);

  const moved = await models.GuildFutureReleaseModel.findById("vechi").lean();
  assert.equal(moved?.futureReleaseChannelId, "c1");
  assert.deepEqual(moved?.futureReleaseGames[0]?.addedAt, addedAt);
  const partial = await models.GuildFutureReleaseModel.findById("partial").lean();
  assert.equal(partial?.futureReleaseSubscribed, true, "valoarea din colectia noua castiga");
  assert.equal(partial?.futureReleaseChannelId, "vechi", "campul lipsa se completeaza");
  assert.equal(await models.GuildFutureReleaseModel.countDocuments({}), 2);
  const legacy = await models.GuildModel.collection.find({}).toArray();
  assert.equal(legacy.some(guild => FUTURE_RELEASE_FIELDS.some(field => field in guild)), false);
  assert.equal(legacy.length, 3);
  await clean();
});

test("real Mongo: dupa oprire, un backup incarcat reporneste cu adevarat notificarile future-release", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  await clean();
  await saveFutureReleaseGame(GuildModel, "g1", { gameName: "silksong", addedBy: "admin" });
  await startFutureReleaseNotifications(GuildModel, "g1", "c1", "a1");
  await persistFutureReleaseState(GuildModel, "g1", "a1", "silksong", {
    baselineDone: true, notifiedThresholdDays: [30], preorderSeen: true, observedPreorderPrice: "$59.99"
  }, new Date());
  const [active] = await reader.listSubscribedGuilds();
  const snapshot = buildConfigSnapshot({ ...active, _id: "g1", futureReleaseSubscribed: true });
  await stopFutureReleaseNotifications(GuildModel, "g1");
  assert.deepEqual(await reader.listSubscribedGuilds(), []);

  await loadConfigBackup(GuildModel, "g1", { name: "b", createdBy: "admin", createdAt: new Date(), snapshot });
  const restored = itemAt(await reader.listSubscribedGuilds(), 0);
  assert.ok(restored.futureReleaseActivationId);
  assert.equal(restored.futureReleaseGames?.[0]?.baselineDone, false, "starea veche nu produce notificari false");
  assert.equal(await canDeliverFutureRelease(GuildModel, {
    guildId: "g1", activationId: restored.futureReleaseActivationId, channelId: "c1", gameName: "silksong"
  }), true);
  await clean();
});

test.after(async () => {
  if (await ready) await mongoose.disconnect();
});
