import test from "node:test";
import assert from "node:assert/strict";

import mongoose from "mongoose";
import { testMongoModels } from "../mongoModelsTestKit.js";
import type { TestMongoModels } from "../mongoModelsTestKit.js";
import { recordOf } from "../../shared/unknownValues.js";
import { SECURITY_FIELDS } from "../../shared/guildSecurityFields.js";
import { routeGuildSliceWrites } from "../../infra/mongo/sliceRoutedGuildModel.js";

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
    { domain: "security", fields: SECURITY_FIELDS, model: models.GuildSecurityModel }
  ], {});
}

let connected = false;
const ready = (async () => {
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-security" });
    connected = true;
  } catch {
    connected = false;
  }
})();

test("toate campurile de securitate declarate exista in schema dedicata", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildSecurityModel } = buildModels();
  const paths = Object.keys(schemaPaths(GuildSecurityModel));
  for (const field of SECURITY_FIELDS) {
    assert.ok(paths.includes(field), `${field} lipseste din colectia dedicata, deci migrarea l-ar pierde`);
  }
});

test("real Mongo: o scriere de securitate ajunge doar in colectia dedicata", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildSecurityModel } = buildModels();
  const guildId = `sec-write-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildSecurityModel.deleteMany({ _id: guildId });

  const store = routed(buildModels());
  await store.updateOne({ _id: guildId }, { $set: { threatProtectionEnabled: true, threatAlertChannelId: "c1" } }, { upsert: true });

  assert.equal(await GuildSecurityModel.countDocuments({ _id: guildId, threatProtectionEnabled: true }), 1);
  const legacy = recordOf(await GuildModel.findOne({ _id: guildId }).lean());
  assert.equal(
    legacy.threatProtectionEnabled,
    undefined,
    "colectia dedicata detine campul, iar migrarea 16 il scoate din documentul vechi; o scriere acolo l-ar reinvia"
  );

  await store.updateOne({ _id: guildId }, { $set: { newAccountAlertChannelId: "canal-25" } }, { upsert: true });
  assert.equal(await GuildSecurityModel.countDocuments({ _id: guildId, newAccountAlertChannelId: "canal-25" }), 1);

  await GuildModel.deleteMany({ _id: guildId });
  await GuildSecurityModel.deleteMany({ _id: guildId });
});

test("real Mongo: o scriere care nu atinge securitatea nu creeaza document dedicat", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildSecurityModel } = buildModels();
  const guildId = `sec-skip-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildSecurityModel.deleteMany({ _id: guildId });

  const store = routed(buildModels());
  await store.updateOne({ _id: guildId }, { $set: { timezone: "Europe/Bucharest" } }, { upsert: true });

  assert.equal(
    await GuildSecurityModel.countDocuments({ _id: guildId }),
    0,
    "colectia de securitate nu se umple cu documente goale la orice scriere de configurare"
  );
  await GuildModel.deleteMany({ _id: guildId });
});

test("real Mongo: mutatiile de array pe campuri de securitate sunt oglindite", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildSecurityModel } = buildModels();
  const guildId = `sec-array-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildSecurityModel.deleteMany({ _id: guildId });

  const store = routed(buildModels());
  await store.updateOne({ _id: guildId }, { $addToSet: { lockedChannelIds: "chan-1" } }, { upsert: true });

  const dedicated = await GuildSecurityModel.findOne({ _id: guildId }).lean();
  assert.deepEqual(dedicated?.lockedChannelIds, ["chan-1"], "un $addToSet pe un camp de securitate ajunge si in colectia dedicata");

  await GuildModel.deleteMany({ _id: guildId });
  await GuildSecurityModel.deleteMany({ _id: guildId });
});

test("conexiunea de test se inchide", async () => {
  await ready;
  if (connected) await mongoose.disconnect();
});
