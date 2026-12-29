import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { testMongoModels } from "../mongoModelsTestKit.js";
import { guildSliceDefinitions } from "../../infra/mongo/guildSliceDefinitions.js";
import { routeGuildSliceWrites } from "../../infra/mongo/sliceRoutedGuildModel.js";
import type { GuildSliceModel } from "../../shared/guildDomainSliceStore.js";
import {
  addYouTubeChannelSubscription,
  clearChannelErrors,
  removeYouTubeChannelSubscription,
  removeYouTubeRouteDestination
} from "../../features/youtube/youtubeGuildConfigRepository.js";
import { deleteFutureReleaseGame, saveFutureReleaseGame } from "../../features/future-release/futureReleaseGamesRepository.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";
const models = testMongoModels();
const GuildModel = routeGuildSliceWrites(models.GuildModel, guildSliceDefinitions<GuildSliceModel>(models), {});

mongoose.set("updatePipeline", true);

const ready = mongoose
  .connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-missing-entries" })
  .then(() => true, () => false);

test("real Mongo: stergerea unui canal YouTube neurmarit nu se raporteaza ca reusita", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  await models.GuildYoutubeStateModel.deleteMany({ _id: "g1" });
  await addYouTubeChannelSubscription(GuildModel, "g1", { channelId: "yt-1", channelName: "Unu", channelUrl: "https://www.youtube.com/channel/yt-1", subscribedAt: new Date() });

  assert.equal(await removeYouTubeChannelSubscription(GuildModel, "g1", "yt-altul"), false);
  assert.equal(await removeYouTubeChannelSubscription(GuildModel, "g1", "yt-1"), true);
  assert.equal(await removeYouTubeChannelSubscription(GuildModel, "g1", "yt-1"), false);
});

test("real Mongo: curatarea erorilor si a rutelor merge si pe un server fara canale YouTube", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  await models.GuildYoutubeStateModel.collection.deleteMany({});
  await GuildModel.updateOne({ _id: "g2" }, { $set: { youtubeNotificationsEnabled: false } }, { upsert: true });

  await assert.doesNotReject(clearChannelErrors(GuildModel, "g2"));
  await assert.doesNotReject(removeYouTubeRouteDestination(GuildModel, "g2", "yt-1", "c1"));
});

test("real Mongo: stergerea unui joc future-release care nu e in lista nu se raporteaza ca reusita", async t => {
  if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
  await models.GuildFutureReleaseModel.deleteMany({ _id: "g3" });
  await saveFutureReleaseGame(GuildModel, "g3", { gameName: "silksong", addedBy: "admin" });

  assert.equal(await deleteFutureReleaseGame(GuildModel, "g3", "zelda"), false);
  assert.equal(await deleteFutureReleaseGame(GuildModel, "g3", "Silksong"), true);
});

test.after(async () => {
  if (await ready) {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
