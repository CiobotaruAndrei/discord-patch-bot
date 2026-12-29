import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { m26_finishMovingSettingsOutOfGuilds } from "../../infra/mongo/migrations/m26_finishMovingSettingsOutOfGuilds.js";
import { guildSliceDefinitions } from "../../infra/mongo/guildSliceDefinitions.js";
import type { MigrationDocument } from "../../infra/mongo/migrations/migrationTypes.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

const OWNERS = guildSliceDefinitions({
  GuildModerationModel: "guildModeration",
  GuildSecurityModel: "guildSecurity",
  GuildYoutubeStateModel: "guildYoutubeState",
  GuildFutureReleaseModel: "guildFutureReleaseState"
});

test("real Mongo: dupa migrarea 26 nicio setare nu mai exista doar in documentul vechi, inclusiv la o reluare", async t => {
  const connection = mongoose.createConnection(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-settings-left" });
  if (!(await connection.asPromise().then(() => true, () => false))) { t.skip("MongoDB indisponibil"); return; }
  const collection = (name: string) => connection.collection<MigrationDocument>(name);
  try {
    await connection.dropDatabase();
    const everyField = Object.fromEntries(OWNERS.flatMap(owner => owner.fields.map(field => [field, `vechi-${field}`])));
    await collection("guilds").insertMany([
      { _id: "g1", currency: "EUR", ...everyField },
      { _id: "g2", threatProtectionEnabled: false, warningChannelId: "avertizari", moderationWarnBanLimit: 0 },
      { _id: "g3", currency: "RON" }
    ]);
    await collection("guildSecurity").insertOne({ _id: "g2", threatProtectionEnabled: true });
    await collection("operationJournal").insertMany([
      { _id: "copie", kind: "guild-slice-copy", status: "pending" }, { _id: "resetare", kind: "reset-config", status: "pending" }
    ]);

    await m26_finishMovingSettingsOutOfGuilds.up({ collection });
    await m26_finishMovingSettingsOutOfGuilds.up({ collection });

    assert.deepEqual(await collection("guilds").find({}).sort({ _id: 1 }).toArray(), [{ _id: "g1", currency: "EUR" }, { _id: "g2" }, { _id: "g3", currency: "RON" }]);
    for (const owner of OWNERS) {
      const moved = await collection(owner.model).findOne({ _id: "g1" });
      assert.deepEqual(moved, { _id: "g1", ...Object.fromEntries(owner.fields.map(field => [field, `vechi-${field}`])) }, owner.domain);
      assert.equal(await collection(owner.model).findOne({ _id: "g3" }), null, "un server fara setari nu primeste document gol");
    }
    assert.deepEqual(
      await collection("guildSecurity").findOne({ _id: "g2" }),
      { _id: "g2", threatProtectionEnabled: true, warningChannelId: "avertizari" },
      "valoarea pe care botul o foloseste deja castiga; doar ce lipsea se completeaza"
    );
    assert.deepEqual(await collection("guildModeration").findOne({ _id: "g2" }), { _id: "g2", moderationWarnBanLimit: 0 });
    assert.deepEqual((await collection("operationJournal").find({}).toArray()).map(entry => entry._id), ["resetare"]);
  } finally {
    await connection.dropDatabase();
    await connection.close();
  }
});
