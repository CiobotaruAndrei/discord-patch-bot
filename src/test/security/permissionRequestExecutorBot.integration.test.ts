import { silentFailures } from "../silentFailures.js";
import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { createPermissionRequestRepository } from "../../features/moderation-guard/permissionRequestRepository.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

test("real Mongo: o aprobare cu bot executor acopera botul numit si nimic altceva", async t => {
  const connection = mongoose.createConnection(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-executor-bot" });
  if (!(await connection.asPromise().then(() => true, () => false))) { t.skip("MongoDB indisponibil"); return; }
  try {
    const requests = connection.collection<{ _id: string; [field: string]: unknown }>("requests");
    await requests.deleteMany({});
    const repository = createPermissionRequestRepository({
      findOne: filter => ({ lean: () => requests.findOne(filter) }),
      find: filter => ({ sort: () => ({ limit: count => ({ lean: () => requests.find(filter).sort({ respondedAt: 1 }).limit(count).toArray() }) }) }),
      updateOne: (filter, update, options) => requests.updateOne(filter, update, { upsert: options?.upsert === true }),
      updateMany: (filter, update) => requests.updateMany(filter, update)
    }, silentFailures);
    const create = async (requestId: string, botId: string | null, approvedBotId?: string): Promise<void> => {
      await repository.create({ requestId, guildId: "g", type: "webhook", requesterId: "om", target: "canal", action: "create", botId, reason: "rss" });
      await repository.resolve("g", requestId, "approved", "owner", approvedBotId ? { botId: approvedBotId } : {});
    };
    const attempt = { target: "canal", action: "create" };

    await create("cu-bot", "bot");
    assert.equal(await repository.consume("g", "webhook", "om", attempt), null, "aprobarea numeste botul, nu omul");
    assert.equal(await repository.consume("g", "webhook", "alt-bot", attempt), null);
    assert.equal(await repository.consume("g", "webhook", "bot", { ...attempt, target: "alt-canal" }), null);
    assert.equal((await repository.consume("g", "webhook", "bot", attempt))?._id, "cu-bot");
    assert.equal(await repository.consume("g", "webhook", "bot", attempt), null, "se foloseste o singura data");

    await create("restrans", null, "bot");
    assert.equal(await repository.consume("g", "webhook", "om", attempt), null);
    assert.equal((await repository.consume("g", "webhook", "bot", attempt))?._id, "restrans");

    await create("fara-bot", null);
    assert.equal(await repository.consume("g", "webhook", "bot", attempt), null);
    assert.equal((await repository.consume("g", "webhook", "om", attempt))?._id, "fara-bot");
  } finally {
    await connection.dropDatabase();
    await connection.close();
  }
});
