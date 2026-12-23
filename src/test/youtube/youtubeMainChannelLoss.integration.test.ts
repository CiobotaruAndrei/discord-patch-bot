import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { createYouTubeRepository } from "../../features/youtube/youtubeRepository.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

test("real Mongo: pierderea canalului principal nu opreste rutele speciale YouTube valide", async t => {
  const connection = mongoose.createConnection(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-youtube-main" });
  if (!(await connection.asPromise().then(() => true, () => false))) { t.skip("MongoDB indisponibil"); return; }
  try {
    const guilds = connection.collection<{ _id: string; [field: string]: unknown }>("guilds");
    await guilds.deleteMany({});
    const base = { youtubeNotificationsEnabled: true, youtubeNotificationChannelId: "principal" };
    await guilds.insertMany([
      { _id: "cu-rute", ...base, youtubeChannelRoutes: [{ channelId: "UC1", discordChannelIds: ["creator"] }] },
      { _id: "fara-rute", ...base, youtubeChannelRoutes: [] }
    ]);
    const alerts: string[] = [];
    const chain = { sort: () => chain, skip: () => chain, limit: () => chain, lean: async () => [] };
    const repository = createYouTubeRepository({
      GuildModel: { updateOne: async (filter, update) => guilds.updateOne(filter, update) },
      GuildSeenYoutubeModel: { create: async doc => doc, bulkWrite: async () => ({}), deleteOne: async () => ({}), deleteMany: async () => ({}) },
      GuildYoutubeErrorModel: { create: async doc => doc, find: () => chain, deleteMany: async () => ({ deletedCount: 0 }) },
      withMongoRetry: async work => work(),
      adminAlert: async (_kind, title) => { alerts.push(title); },
      logger: () => undefined
    });
    await repository.disableNotificationsForChannelError("cu-rute", "principal", "Missing Access");
    await repository.disableNotificationsForChannelError("fara-rute", "principal", "Missing Access");
    const rows = await guilds.find({}).sort({ _id: 1 }).toArray();
    assert.deepEqual(rows.map(row => [row._id, row.youtubeNotificationsEnabled, row.youtubeNotificationChannelId]), [
      ["cu-rute", true, null],
      ["fara-rute", false, null]
    ]);
    assert.deepEqual(alerts, ["Canalul principal YouTube a fost scos; raman active doar rutele speciale", "Notificarile YouTube au fost oprite"]);
  } finally {
    await connection.dropDatabase();
    await connection.close();
  }
});
