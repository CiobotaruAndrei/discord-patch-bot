import test, { mock } from "node:test";
import assert from "node:assert/strict";

import mongoose from "mongoose";
import { testMongoModels } from "../mongoModelsTestKit.js";
import { createMongoRetry } from "../../infra/mongo/mongoRetry.js";
import { repeatCollectionCalls } from "../../infra/mongo/repeatedCollectionCalls.js";
import { setLockedChannelPermissionState } from "../../features/channel-lock/lockedChannelsRepository.js";
import { startFutureReleaseNotifications } from "../../features/future-release/futureReleaseGamesRepository.js";
import { addYouTubeRouteDestination } from "../../features/youtube/youtubeGuildConfigRepository.js";
import { createModerationStore } from "../../features/moderation/moderationStore.js";
import { saveMute, saveTimeout } from "../../features/moderation/sanctionRepository.js";
import { addWarning } from "../../features/moderation/warningRepository.js";
import { createOutboxRepository } from "../../features/notification-outbox/outboxRepository.js";
import { createSeenRepository } from "../../features/seen-items/seenRepository.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";
const guildId = `repeat-${Date.now()}`;
const OPERATIONS = ["insertOne", "updateOne", "deleteOne", "findOneAndUpdate", "bulkWrite", "findOne", "find"] as const;

let connected = false;
let interrupted: { operation: string; times: number } = { operation: "", times: 0 };
const calls = new Map<string, number>();
const lost = () => new mongoose.mongo.MongoServerError({ message: "raspuns pierdut", code: 11600 });

for (const name of OPERATIONS) {
  const original: unknown = Reflect.get(mongoose.mongo.Collection.prototype, name);
  if (typeof original !== "function") throw new Error(name);
  mock.method(mongoose.mongo.Collection.prototype, name, function counted(this: unknown, ...args: unknown[]): unknown {
    calls.set(name, (calls.get(name) ?? 0) + 1);
    const result: unknown = Reflect.apply(original, this, args);
    if (interrupted.operation !== name || interrupted.times <= 0) return result;
    interrupted.times--;
    if (result instanceof mongoose.mongo.FindCursor) {
      mock.method(result, "toArray", async () => { throw lost(); });
      return result;
    }
    return Promise.resolve(result).then(() => { throw lost(); });
  });
}

mongoose.set("updatePipeline", true);
const retry = createMongoRetry({ mongoose, logger: () => undefined, env: { MONGO_RETRY_ATTEMPTS: 2 } });
const models = testMongoModels();
for (const collection of Object.values(mongoose.connection.collections)) repeatCollectionCalls(collection, retry.repeatOperation);

const ready = mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-repeated" }).then(() => { connected = true; }, () => undefined);

function real(name: string, work: () => Promise<void>): void {
  test(`real Mongo: ${name}`, async t => {
    await ready;
    if (!connected) { t.skip("MongoDB indisponibil (porneste un Mongo si seteaza MONGO_URI)"); return; }
    calls.clear();
    await Promise.all([GuildSeenYoutubeModel.init(), GuildSeenDiscountModel.init()]);
    await work();
  });
}

const { BugReportModel, GuildSeenDiscountModel, GuildSeenUpdateModel, GuildSeenDlcModel, GuildSeenYoutubeModel, PersonalPriceAlertModel, GuildModel, GuildModerationModel, GuildSecurityModel, GuildFutureReleaseModel, GuildYoutubeStateModel, NotificationOutboxModel, NotificationOutboxSentModel } = models;

real("un document creat, al carui raspuns s-a pierdut, este confirmat si ramane unul singur", async () => {
  interrupted = { operation: "insertOne", times: 1 };
  const created = await GuildSeenYoutubeModel.create({ guildId, channelId: "c", videoId: "v", seenAt: new Date() });
  assert.ok(created._id);
  assert.equal(await GuildSeenYoutubeModel.countDocuments({ guildId }), 1);
  interrupted = { operation: "insertOne", times: 3 };
  await GuildSeenYoutubeModel.create({ guildId, channelId: "c", videoId: "trei raspunsuri pierdute", seenAt: new Date() });
  assert.equal(await GuildSeenYoutubeModel.countDocuments({ guildId }), 2, "altfel notificarea s-ar pune inca o data in coada");
  await assert.rejects(GuildSeenYoutubeModel.create({ guildId, channelId: "c", videoId: "v", seenAt: new Date() }), { code: 11000 }, "documentul altcuiva ramane un duplicat");
});

real("o citire intrerupta se repeta, cu acelasi filtru", async () => {
  interrupted = { operation: "find", times: 2 };
  const docs = await GuildSeenYoutubeModel.find({ guildId }).lean();
  assert.equal(docs.length, 2);
  assert.equal(calls.get("find"), 3);
});

real("o valoare scrisa se confirma ca schimbata, iar un contor nu creste de doua ori", async () => {
  await PersonalPriceAlertModel.updateOne({ _id: "alerta" }, { $set: { userId: guildId, deliveries: 0 } }, { upsert: true, strict: false });
  interrupted = { operation: "updateOne", times: 1 };
  const paused = await PersonalPriceAlertModel.updateOne({ _id: "alerta" }, { $set: { pausedAt: new Date() } });
  assert.equal(paused.modifiedCount, 1);
  interrupted = { operation: "updateOne", times: 1 };
  await assert.rejects(PersonalPriceAlertModel.updateOne({ _id: "alerta" }, { $inc: { deliveries: 1 } }, { strict: false }), /raspuns pierdut/);
  const saved = await PersonalPriceAlertModel.collection.findOne({ userId: guildId });
  assert.equal(saved?.deliveries, 1);
});

real("o stergere cu rezultat necunoscut nu este raportata drept inexistenta", async () => {
  const report = await BugReportModel.create({ guildId, reportType: "x", gameKey: "g", description: "d", authorId: "a", dedupeKey: guildId, createdAt: new Date() });
  interrupted = { operation: "deleteOne", times: 1 };
  await assert.rejects(BugReportModel.deleteOne({ _id: report._id }), /raspuns pierdut/);
  assert.equal(await BugReportModel.countDocuments({ guildId }), 0);
});

real("marcarea unei reduceri ca vazuta se repeta cand raspunsul se pierde, fara dublura", async () => {
  const seen = createSeenRepository({
    adminAlert: async () => undefined,
    GuildModel, GuildSeenDiscountModel, GuildSeenUpdateModel, GuildSeenDlcModel,
    SEEN_PER_GAME_LIMIT: 10, DEALS_HISTORY_LIMIT: 10, OP_UPDATE_OPTS: {}
  });
  interrupted = { operation: "bulkWrite", times: 1 };
  await seen.seedSeenDiscounts(guildId, ["hash"]);
  await seen.seedSeenDiscounts(guildId, ["hash"]);
  assert.deepEqual(await seen.loadSeenDiscountHashes(guildId), ["hash"]);
});

real("confirmarea livrarii, al carei raspuns s-a pierdut, ramane a instantei care a trimis mesajul", async () => {
  const repository = createOutboxRepository({ NotificationOutboxModel, NotificationOutboxSentModel, withMongoRetry: retry.withMongoRetry, logger: () => undefined });
  const job = await NotificationOutboxModel.create({ guildId, channelId: "c", kind: "update", payload: {}, dedupeKey: guildId, lockedBy: "w1", leaseVersion: 1, status: "leased" });
  interrupted = { operation: "updateOne", times: 1 };
  assert.equal(await repository.markDeliveryAccepted({ _id: job._id, lockedBy: "w1", leaseVersion: 1 }, new Date()), 1, "altfel mesajul ar pleca a doua oara");
});

real("timeout, mute, avertisment si canal blocat se salveaza o singura data cand raspunsul se pierde", async () => {
  const store = createModerationStore(GuildModel, GuildModerationModel);
  const sanction = { userId: "u1", username: "Ana", moderatorId: "m", appliedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) };
  const interrupt = (operation: string): void => { interrupted = { operation, times: 1 }; };
  interrupt("updateOne");
  await saveTimeout(store, guildId, sanction);
  interrupt("updateOne");
  await saveMute(store, guildId, sanction);
  const warning = { warningId: "w1", userId: "u1", username: "Ana", moderatorId: "m", warnedAt: new Date() };
  interrupt("findOneAndUpdate");
  assert.deepEqual(await addWarning(store, guildId, warning), { count: 1, limit: 0 });
  assert.deepEqual(await addWarning(store, guildId, { ...warning, warningId: "w2" }), { count: 2, limit: 0 });
  const saved = await GuildModerationModel.findById(guildId).lean();
  assert.deepEqual([saved?.moderationTimeouts?.length, saved?.moderationMutes?.length, saved?.moderationWarnings?.length], [0, 1, 2]);

  interrupt("updateOne");
  await setLockedChannelPermissionState(GuildSecurityModel, guildId, "c1", "inherit", true);
  interrupt("updateOne");
  await startFutureReleaseNotifications(GuildFutureReleaseModel, guildId, "c1", "a1");
  assert.equal((await GuildSecurityModel.findById(guildId).lean())?.lockedChannelPermissions?.length, 1);
  assert.equal((await GuildFutureReleaseModel.findById(guildId).lean())?.futureReleaseActivationId, "a1");
  interrupt("findOneAndUpdate");
  assert.deepEqual(await addYouTubeRouteDestination(GuildYoutubeStateModel, guildId, "yt", "c1"), { saved: true });
  assert.equal(interrupted.times, 0, "fiecare intrerupere a fost chiar simtita");
});

real("o scriere care nu se declara repetabila se opreste la primul raspuns pierdut", async () => {
  interrupted = { operation: "findOneAndUpdate", times: 1 };
  await assert.rejects(GuildModerationModel.findOneAndUpdate({ _id: guildId }, [{ $set: { moderationWarnBanLimit: 3 } }]).lean().exec(), /raspuns pierdut/);
  assert.equal(calls.get("findOneAndUpdate"), 1);
});

real("inchide conexiunea de test", async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
