import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { ALL_MIGRATIONS } from "../../infra/mongo/migrations/registry.js";
import { m25_moveProtectionSettingsIntoSecurity } from "../../infra/mongo/migrations/m25_moveProtectionSettingsIntoSecurity.js";
import { routeGuildSliceWrites } from "../../infra/mongo/sliceRoutedGuildModel.js";
import { SECURITY_FIELDS } from "../../shared/guildSecurityFields.js";
import { distrustRaidBot, trustRaidBot } from "../../features/anti-raid/trustedRaidBots.js";
import { saveAntiRaidThresholds, saveProtectionEnabled } from "../../features/protection-settings/protectionSettingsRepository.js";
import { testMongoModels } from "../mongoModelsTestKit.js";
import type { MigrationDocument } from "../../infra/mongo/migrations/migrationTypes.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";
const THRESHOLDS = { joinsPerMinute: 12 };

async function withDatabase(name: string, t: { skip: (reason: string) => void }, run: (collection: (name: string) => mongoose.Collection<MigrationDocument>) => Promise<void>): Promise<void> {
  const connection = mongoose.createConnection(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: `discord-patch-bot-itest-${name}` });
  if (!(await connection.asPromise().then(() => true, () => false))) { t.skip("MongoDB indisponibil"); return; }
  try {
    await connection.dropDatabase();
    await run(collection => connection.collection<MigrationDocument>(collection));
  } finally {
    await connection.dropDatabase();
    await connection.close();
  }
}

test("real Mongo: protectiile pornite raman pornite dupa mutare, inclusiv la o reluare", async t => {
  await withDatabase("protection-move", t, async collection => {
    await collection("guilds").insertOne({
      _id: "g1", currency: "EUR", antiRaidEnabled: true, antiRaidThresholds: THRESHOLDS, antiRaidTrustedBotIds: ["b1"],
      moderationGuardEnabled: true, permissionRequestChannelId: "aprobari", adProtectionEnabled: false, adAlertChannelId: null
    });
    await collection("guilds").insertOne({ _id: "g2", currency: "RON" });
    await collection("guilds").insertOne({ _id: "g3", antiRaidEnabled: false, adAlertChannelId: "reclame" });
    await collection("guildSecurity").insertOne({ _id: "g1", threatProtectionEnabled: true });
    await collection("guildSecurity").insertOne({ _id: "g3", antiRaidEnabled: true });

    await m25_moveProtectionSettingsIntoSecurity.up({ collection });
    await m25_moveProtectionSettingsIntoSecurity.up({ collection });

    assert.deepEqual(await collection("guilds").find({}).sort({ _id: 1 }).toArray(), [
      { _id: "g1", currency: "EUR" }, { _id: "g2", currency: "RON" }, { _id: "g3" }
    ]);
    assert.deepEqual(await collection("guildSecurity").findOne({ _id: "g1" }), {
      _id: "g1", threatProtectionEnabled: true, permissionRequestChannelId: "aprobari", moderationGuardEnabled: true,
      antiRaidEnabled: true, antiRaidThresholds: THRESHOLDS, antiRaidTrustedBotIds: ["b1"], adAlertChannelId: null, adProtectionEnabled: false
    });
    assert.equal(await collection("guildSecurity").findOne({ _id: "g2" }), null, "un server fara protectii nu primeste document gol");
    assert.deepEqual(
      await collection("guildSecurity").findOne({ _id: "g3" }),
      { _id: "g3", antiRaidEnabled: true, adAlertChannelId: "reclame" },
      "ce a scris deja codul nou nu este inlocuit cu valoarea veche"
    );
  });
});

test("real Mongo: o baza veche trecuta prin migrarile 16-25 nu pierde canalul de aprobari ales de admin", async t => {
  await withDatabase("protection-replay", t, async collection => {
    await collection("guilds").insertOne({
      _id: "g1", permissionRequestChannelId: "aprobari", botAddAlertChannelId: "boti", botAddProtectionEnabled: true, threatProtectionEnabled: true
    });
    for (const id of [16, 18, 19, 20, 25]) {
      const migration = ALL_MIGRATIONS.find(entry => entry.id === id);
      assert.ok(migration, `migrarea ${id}`);
      await migration.up({ collection });
    }
    const security = await collection("guildSecurity").findOne({ _id: "g1" });
    assert.equal(security?.permissionRequestChannelId, "aprobari");
    assert.equal(security?.moderationGuardEnabled, true);
    assert.equal(security?.threatProtectionEnabled, true);
    assert.deepEqual(await collection("guilds").find({}).toArray(), [{ _id: "g1" }]);
  });
});

test("real Mongo: comenzile de protectie scriu doar in guildSecurity", async t => {
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-protection-writes" });
  } catch {
    t.skip("MongoDB indisponibil");
    return;
  }
  try {
    const { GuildModel, GuildSecurityModel } = testMongoModels();
    await mongoose.connection.dropDatabase();
    const model = routeGuildSliceWrites(GuildModel, [{ domain: "security", fields: SECURITY_FIELDS, model: GuildSecurityModel }], {});
    await saveProtectionEnabled(model, "g1", "antiRaidEnabled", true);
    await saveAntiRaidThresholds(model, "g1", THRESHOLDS);
    await trustRaidBot(model, "g1", "b1");
    await trustRaidBot(model, "g1", "b2");
    await distrustRaidBot(model, "g1", "b1");
    const stored = await GuildSecurityModel.findOne({ _id: "g1" }).lean();
    assert.equal(stored?.antiRaidEnabled, true);
    assert.deepEqual(stored?.antiRaidThresholds, THRESHOLDS);
    assert.deepEqual(stored?.antiRaidTrustedBotIds, ["b2"]);
    assert.equal(await GuildModel.countDocuments({ _id: "g1" }), 0);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
