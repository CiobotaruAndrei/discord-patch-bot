import test from "node:test";
import assert from "node:assert/strict";

import mongoose from "mongoose";
import { testMongoModels } from "../mongoModelsTestKit.js";
import type { TestMongoModels } from "../mongoModelsTestKit.js";
import { resolveDocument } from "../../features/moderation/moderationModel.js";
import type { ModerationGuildModel } from "../../features/moderation/moderationModel.js";
import { listOf } from "../../shared/unknownValues.js";
import { createModerationStore } from "../../features/moderation/moderationStore.js";
import { createModerationLifecycleRuntime } from "../../features/moderation/moderationLifecycleRuntime.js";
import { addWarning, MAX_WARNINGS_PER_MEMBER } from "../../features/moderation/warningRepository.js";
import { getModerationState } from "../../features/moderation/moderationStateReader.js";
import { m14_moveModerationStateIntoCollection } from "../../infra/mongo/migrations/m14_moveModerationStateIntoCollection.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

async function readDoc(model: ModerationGuildModel, guildId: string): Promise<Record<string, unknown> | null> {
  return resolveDocument(model.findOne({ _id: guildId }));
}

function buildModels(): TestMongoModels {
  return testMongoModels();
}

mongoose.set("updatePipeline", true);

let connected = false;
const ready = (async () => {
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-moderation-truth" });
    connected = true;
  } catch {
    connected = false;
  }
})();

function expiredTimeout(userId: string) {
  return {
    userId,
    username: userId,
    moderatorId: "mod",
    appliedAt: new Date(Date.now() - 120_000),
    expiresAt: new Date(Date.now() - 60_000),
    reason: "expirat"
  };
}

test("real Mongo: curatarea periodica prin model brut lasa sanctiunea expirata in colectia dedicata", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildModerationModel } = buildModels();
  const guildId = `mod-divergent-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildModerationModel.deleteMany({ _id: guildId });

  const db = mongoose.connection.db;
  assert.ok(db, "conexiunea are o baza de date");
  await db.collection<{ _id: string } & Record<string, unknown>>("guilds").insertOne({ _id: guildId, moderationTimeouts: [expiredTimeout("u1")] });
  await GuildModerationModel.updateOne({ _id: guildId }, { $set: { moderationTimeouts: [expiredTimeout("u1")] } }, { upsert: true });

  const legacyLifecycle = createModerationLifecycleRuntime(GuildModel, () => undefined);
  await legacyLifecycle.cleanupExpired();

  const dedicated = await readDoc(GuildModerationModel, guildId);
  assert.equal(
    listOf(dedicated?.moderationTimeouts).length,
    1,
    "exact divergenta raportata: colectia dedicata pastreaza sanctiunea expirata, deci ea reapare la urmatoarea citire"
  );

  await GuildModel.deleteMany({ _id: guildId });
  await GuildModerationModel.deleteMany({ _id: guildId });
});

test("real Mongo: curatarea prin fatada lasa aceeasi stare in ambele colectii", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildModerationModel } = buildModels();
  const guildId = `mod-single-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildModerationModel.deleteMany({ _id: guildId });

  const db = mongoose.connection.db;
  assert.ok(db, "conexiunea are o baza de date");
  await db.collection<{ _id: string } & Record<string, unknown>>("guilds").insertOne({ _id: guildId, moderationTimeouts: [expiredTimeout("u1")] });
  await GuildModerationModel.updateOne({ _id: guildId }, { $set: { moderationTimeouts: [expiredTimeout("u1")] } }, { upsert: true });

  const store = createModerationStore(GuildModel, GuildModerationModel);
  const lifecycle = createModerationLifecycleRuntime(store, () => undefined);
  await lifecycle.cleanupExpired();

  const dedicated = await readDoc(GuildModerationModel, guildId);
  assert.deepEqual(dedicated?.moderationTimeouts, [], "colectia dedicata vede aceeasi curatare ca documentul vechi");
  const state = await getModerationState(store, guildId);
  assert.deepEqual(state.moderationTimeouts, [], "o comanda care citeste dupa curatare nu mai vede sanctiunea expirata");

  await GuildModel.deleteMany({ _id: guildId });
  await GuildModerationModel.deleteMany({ _id: guildId });
});

test("real Mongo: avertismentele unui membru nu le imping afara pe ale altuia, iar plafonul e pe membru", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildModerationModel } = buildModels();
  const guildId = `mod-warn-${Date.now()}`;
  const warning = (userId: string, index: number) => ({
    warningId: `${userId}-${index}`, userId, username: userId, moderatorId: "mod", warnedAt: new Date(Date.now() - 10_000 + index)
  });
  await GuildModerationModel.updateOne(
    { _id: guildId },
    { $set: { moderationWarnings: [warning("vechi", 0), ...Array.from({ length: 600 }, (_, index) => warning(`altul-${index % 60}`, index)), ...Array.from({ length: MAX_WARNINGS_PER_MEMBER }, (_, index) => warning("$insistent", index))] } },
    { upsert: true }
  );
  const store = createModerationStore(GuildModel, GuildModerationModel);

  const returning = await addWarning(store, guildId, warning("vechi", 1));
  assert.equal(returning.count, 2, "primul avertisment al membrului nu a disparut in spatele celorlalte 600");
  const capped = await addWarning(store, guildId, warning("$insistent", 999));
  assert.equal(capped.count, MAX_WARNINGS_PER_MEMBER);
  const kept = listOf((await readDoc(GuildModerationModel, guildId))?.moderationWarnings);
  assert.equal(kept.length, 2 + 600 + MAX_WARNINGS_PER_MEMBER);

  await GuildModel.deleteMany({ _id: guildId });
  await GuildModerationModel.deleteMany({ _id: guildId });
});

test("real Mongo: migrarea 14 muta starea si scoate campurile vechi din Guild", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  const { GuildModel, GuildModerationModel } = buildModels();
  const guildId = `mod-migrate-${Date.now()}`;
  await GuildModel.deleteMany({ _id: guildId });
  await GuildModerationModel.deleteMany({ _id: guildId });
  const db = mongoose.connection.db;
  assert.ok(db, "conexiunea are o baza de date");
  await db.collection<{ _id: string } & Record<string, unknown>>("guilds").insertOne({ _id: guildId, moderationWarnBanLimit: 3, moderationTimeouts: [expiredTimeout("u3")] });
  await m14_moveModerationStateIntoCollection.up(db);

  const moved = await readDoc(GuildModerationModel, guildId);
  assert.equal(moved?.moderationWarnBanLimit, 3, "starea a ajuns in colectia dedicata");
  assert.equal(listOf(moved?.moderationTimeouts).length, 1, "si listele au fost mutate");

  const legacy = await readDoc(GuildModel, guildId);
  assert.equal(legacy?.moderationWarnBanLimit, undefined, "campul vechi a fost scos din Guild");
  assert.equal(legacy?.moderationTimeouts, undefined, "documentul vechi nu mai are lista de sanctiuni");

  await GuildModel.deleteMany({ _id: guildId });
  await GuildModerationModel.deleteMany({ _id: guildId });
});

test("conexiunea de test se inchide", async () => {
  await ready;
  if (connected) await mongoose.disconnect();
});
