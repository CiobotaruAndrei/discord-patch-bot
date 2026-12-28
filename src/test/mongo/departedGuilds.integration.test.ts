import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createDepartedGuildStore } from "../../infra/mongo/departedGuildStore.js";
import { createDepartedGuildCleanup, DEPARTED_GUILD_RETENTION_MS } from "../../features/guild-config/departedGuildCleanup.js";
import { testMongoModels } from "../mongoModelsTestKit.js";

const uri = process.env.MONGO_TEST_URI || "mongodb://127.0.0.1:27017";
const SHARED_MODELS = [
  "AdminAlertCooldown", "CircuitBreaker", "DealPriceSnapshot", "FetchSnapshot", "GuildDeparture", "JobLock", "NotificationOutboxSent",
  "OperationJournal", "OperatorActivity", "PersonalPriceAlert", "PlayerCountHistory", "PlayerCountRecord", "PlayerCountSnapshot", "ReviewTrendSnapshot", "System"
];
const STAYS = "100000000000000001";
const LEFT = "100000000000000002";

function clientIn(present: string[], fetchGuild: (id: string) => Promise<unknown>) {
  return { isReady: () => true, guilds: { cache: { values: () => present.map(id => ({ id })) }, fetch: fetchGuild } };
}

function discordError(code: number): Error {
  return Object.assign(new Error(`discord ${code}`), { code });
}

test("fiecare colectie cu date ale unui server este golita la 30 de zile dupa plecare, iar celelalte servere raman neatinse", async t => {
  const dbName = `itest-plecate-${process.pid}-${Date.now()}`;
  try {
    await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 1500, autoIndex: false });
  } catch {
    t.skip("MongoDB local indisponibil");
    return;
  }
  try {
    const models = testMongoModels();
    const guildDocuments = [models.GuildModel, models.GuildModerationModel, models.GuildSecurityModel, models.GuildYoutubeStateModel, models.GuildFutureReleaseModel];
    const documentCollections = guildDocuments.map(model => model.collection.collectionName);
    const recordCollections = Object.values(models).filter(model => model.schema.path("guildId") !== undefined).map(model => model.collection.collectionName);
    const shared = Object.values(models).map(model => model.modelName)
      .filter(name => !guildDocuments.some(model => model.modelName === name) && !Object.values(models).some(model => model.modelName === name && model.schema.path("guildId") !== undefined));
    assert.deepEqual(shared.sort(), SHARED_MODELS, "un model nou trebuie sa aiba guildId sau sa nu tina date ale unui server");
    for (const id of [STAYS, LEFT]) {
      for (const name of documentCollections) await mongoose.connection.collection<{ _id: string }>(name).insertOne({ _id: id });
      for (const name of recordCollections) await mongoose.connection.collection(name).insertOne({ guildId: id });
    }
    let clock = Date.parse("2026-12-01T00:00:00Z");
    let answer: () => Promise<unknown> = async () => { throw discordError(500); };
    const reconcile = createDepartedGuildCleanup({
      store: createDepartedGuildStore(models), client: clientIn([STAYS], () => answer()), logger: () => undefined, now: () => new Date(clock)
    });
    const remaining = async (id: string) => {
      let count = 0;
      for (const name of documentCollections) count += await mongoose.connection.collection<{ _id: string }>(name).countDocuments({ _id: id });
      for (const name of recordCollections) count += await mongoose.connection.collection(name).countDocuments({ guildId: id });
      return count;
    };
    const everything = documentCollections.length + recordCollections.length;

    await reconcile();
    clock += DEPARTED_GUILD_RETENTION_MS - 1;
    answer = async () => { throw discordError(10004); };
    await reconcile();
    assert.equal(await remaining(LEFT), everything, "inainte de 30 de zile nu se sterge nimic");

    clock += 1;
    answer = async () => { throw discordError(500); };
    await reconcile();
    assert.equal(await remaining(LEFT), everything, "o eroare Discord nu dovedeste plecarea");

    answer = async () => { throw discordError(10004); };
    await reconcile();
    assert.equal(await remaining(LEFT), 0);
    assert.equal(await remaining(STAYS), everything);
    assert.equal(await models.GuildDepartureModel.countDocuments({}), 0);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
