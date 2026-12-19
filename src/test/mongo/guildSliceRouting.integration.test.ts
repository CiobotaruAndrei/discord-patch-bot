import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import attachMongoModels from "../../infra/mongo/models.js";
import attachGuildSettings from "../../infra/mongo/guildSettings.js";
import attachGuildSliceSources from "../../infra/mongo/guildSliceSources.js";
import { createGuildSettingsEventBus } from "../../infra/mongo/guildSettingsEventBus.js";
import { routeGuildSliceWrites } from "../../infra/mongo/sliceRoutedGuildModel.js";
import { m20_reconcileSliceFieldsWrittenToGuilds } from "../../infra/mongo/migrations/m20_reconcileSliceFieldsWrittenToGuilds.js";
import { applyGuildConfigUpdate } from "../../features/guild-config/guildConfigRepository.js";
import { recordBotObservationEvent, startBotObservation } from "../../features/command-security/bot-and-account-security/botObservationRepository.js";
import { createModerationStore } from "../../features/moderation/moderationStore.js";
import { addYouTubeChannelSubscription } from "../../features/youtube/youtubeGuildConfigRepository.js";
import { getModerationState } from "../../features/moderation/moderationStateReader.js";
import { cleanupExpiredModeration, removeModeration, saveTimeout } from "../../features/moderation/sanctionRepository.js";
import { addWarning, removeWarningById, setWarnBanLimit, setWarningChannel } from "../../features/moderation/warningRepository.js";
import { MODERATION_FIELDS } from "../../shared/guildModerationFields.js";
import { SECURITY_FIELDS } from "../../shared/guildSecurityFields.js";
import { YOUTUBE_FIELDS } from "../../shared/guildYoutubeFields.js";
import attachDomain from "../../shared/domain.js";
import type { MongoModelsContext } from "../../infra/mongo/models.js";

type RawSliceDoc = { _id: string } & Record<string, unknown>;

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

const domain = attachDomain.buildFrom({});
const guildSettingsBus = createGuildSettingsEventBus();
const context: MongoModelsContext = {
  mongoose,
  guildSettingsBus,
  SUPPORTED_CURRENCIES: domain.SUPPORTED_CURRENCIES,
  DEFAULT_CURRENCY: domain.DEFAULT_CURRENCY,
  ONE_DAY_MS: 86_400_000,
  env: {
    GUILD_AUDIT_LOG_TTL_DAYS: 180,
    GUILD_SEEN_DISCOUNT_TTL_DAYS: 60,
    NOTIFICATION_OUTBOX_SENT_TTL_HOURS: 24,
    NOTIFICATION_HISTORY_TTL_DAYS: 30,
    FEEDBACK_REPORT_TTL_DAYS: 90,
    NOTIFICATION_DEAD_LETTER_REPLAY_TTL_DAYS: 7
  }
};
const models = attachMongoModels.buildFrom(context);
const GuildModel = routeGuildSliceWrites(models.GuildModel, [
  { domain: "moderation", fields: MODERATION_FIELDS, model: models.GuildModerationModel },
  { domain: "security", fields: SECURITY_FIELDS, model: models.GuildSecurityModel },
  { domain: "youtube", fields: YOUTUBE_FIELDS, model: models.GuildYoutubeStateModel }
], {});
const moderation = createModerationStore(GuildModel, models.GuildModerationModel);
const settings = attachGuildSettings.buildFrom({
  env: { GUILD_CACHE_TTL_MS: 60_000, GUILD_CACHE_MAX_SIZE: 100 },
  GuildModel: models.GuildModel,
  guildSettingsBus,
  ...attachGuildSliceSources.buildFrom({
    logger: () => undefined,
    GuildModerationModel: models.GuildModerationModel,
    GuildSecurityModel: models.GuildSecurityModel,
    GuildYoutubeStateModel: models.GuildYoutubeStateModel,
    GuildFutureReleaseModel: models.GuildFutureReleaseModel
  })
});

mongoose.set("updatePipeline", true);

const ready = mongoose
  .connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-slice-routing" })
  .then(() => true, () => false);

let sequence = 0;
async function freshGuild(): Promise<string> {
  sequence += 1;
  return `slice-${process.pid}-${Date.now()}-${sequence}`;
}

function warning(warningId: string) {
  return { warningId, userId: "u1", username: "U1", moderatorId: "m1", warnedAt: new Date() };
}

test("real Mongo: o setare de securitate schimbata prin comanda e cea citita, inclusiv la a doua schimbare", async t => {
  if (!await ready) { t.skip("MongoDB indisponibil"); return; }
  const guildId = await freshGuild();
  for (const enabled of [true, false, true]) {
    await applyGuildConfigUpdate(GuildModel, guildId, { threatProtectionEnabled: enabled });
    const read = await settings.getGuildSettings(guildId);
    assert.equal(read?.threatProtectionEnabled, enabled, "cititorul vede ultima comanda, fara invalidare manuala a cache-ului");
  }
});

test("real Mongo: limita de warn si numaratoarea vin din aceeasi colectie", async t => {
  if (!await ready) { t.skip("MongoDB indisponibil"); return; }
  const guildId = await freshGuild();
  await setWarnBanLimit(moderation, guildId, 3);
  assert.deepEqual(await addWarning(moderation, guildId, warning("w1")), { count: 1, limit: 3 });
  assert.deepEqual(await addWarning(GuildModel, guildId, warning("w2")), { count: 2, limit: 3 }, "protectia la reclame foloseste modelul rutat si vede aceeasi stare");
  assert.equal(await removeWarningById(moderation, guildId, "inexistent"), false, "un ID necunoscut nu e raportat drept sters");
  assert.equal(await removeWarningById(moderation, guildId, "w2"), true);
  assert.deepEqual(await addWarning(moderation, guildId, warning("w3")), { count: 2, limit: 3 }, "avertismentul sters nu se mai numara");
  assert.equal(await removeModeration(moderation, guildId, "moderationMutes", "u1"), false, "nu se raporteaza ridicarea unui mute care nu exista");
});

test("real Mongo: sanctiunile expirate se curata, iar motivul care incepe cu $ se pastreaza", async t => {
  if (!await ready) { t.skip("MongoDB indisponibil"); return; }
  const guildId = await freshGuild();
  await saveTimeout(moderation, guildId, {
    userId: "u1", username: "$ana", moderatorId: "m1", appliedAt: new Date(), expiresAt: new Date(Date.now() + 60_000), reason: "$100 scam"
  });
  const [record] = (await getModerationState(moderation, guildId)).moderationTimeouts ?? [];
  assert.equal(record.reason, "$100 scam");
  assert.equal(record.username, "$ana");
  assert.ok(record.expiresAt instanceof Date, "data ramane data, altfel curatarea periodica nu o mai potriveste");
  await cleanupExpiredModeration(moderation, new Date(Date.now() + 120_000));
  assert.deepEqual((await getModerationState(moderation, guildId)).moderationTimeouts, []);
});

test("real Mongo: canalul de avertizare setat din moderare ajunge la cititorul de setari", async t => {
  if (!await ready) { t.skip("MongoDB indisponibil"); return; }
  const guildId = await freshGuild();
  await applyGuildConfigUpdate(GuildModel, guildId, { purgeAmount: 5 });
  await setWarningChannel(moderation, guildId, "canal-avertizari");
  assert.equal((await settings.getGuildSettings(guildId))?.warningChannelId, "canal-avertizari");
});

test("real Mongo: observarea unui bot pastreaza deduplicarea prin filtrul conditionat", async t => {
  if (!await ready) { t.skip("MongoDB indisponibil"); return; }
  const guildId = await freshGuild();
  const joinedAt = new Date();
  const start = { botId: "b1", requesterId: "u1", approval: "owner" as const, initialRisk: "normal" as const, joinedAt };
  await startBotObservation(GuildModel, guildId, start);
  await startBotObservation(GuildModel, guildId, start);
  await Promise.all([
    startBotObservation(GuildModel, guildId, { ...start, botId: "b2" }),
    startBotObservation(GuildModel, guildId, { ...start, botId: "b2" })
  ]);
  const event = { key: "e1", kind: "role", at: joinedAt, confirmed: true };
  assert.equal((await recordBotObservationEvent(GuildModel, guildId, "b1", event)).duplicate, false);
  assert.equal((await recordBotObservationEvent(GuildModel, guildId, "b1", event)).duplicate, true);
  const stored = await models.GuildSecurityModel.findById(guildId).lean();
  assert.deepEqual(stored?.botObservations?.map(entry => entry.botId).sort(), ["b1", "b2"]);
});

test("real Mongo: abonarea YouTube pastreaza numele care incepe cu $ si data reala", async t => {
  if (!await ready) { t.skip("MongoDB indisponibil"); return; }
  const guildId = await freshGuild();
  await addYouTubeChannelSubscription(GuildModel, guildId, {
    channelId: "c1", channelName: "$uicideboy$", channelUrl: "https://example.test/c1", subscribedAt: new Date()
  });
  const read = await settings.getGuildSettings(guildId);
  assert.equal(read?.youtubeChannels?.[0].channelName, "$uicideboy$");
  assert.ok(read?.youtubeChannels?.[0].subscribedAt instanceof Date);
});

test("real Mongo: migrarea 20 aduce starea scrisa de comenzi in documentul vechi si repara datele text", async t => {
  if (!await ready) { t.skip("MongoDB indisponibil"); return; }
  const guildId = await freshGuild();
  const { connection } = mongoose;
  await connection.collection<RawSliceDoc>("guilds").insertOne({
    _id: guildId,
    threatProtectionEnabled: false,
    moderationWarnings: [warning("w1")],
    youtubeChannels: [{ channelId: "dezabonat" }],
    timezone: "UTC"
  });
  await connection.collection<RawSliceDoc>("guildSecurity").insertOne({ _id: guildId, threatProtectionEnabled: true, purgeAmount: 9 });
  await connection.collection<RawSliceDoc>("guildYoutubeState").insertOne({
    _id: guildId, youtubeChannels: [{ channelId: "activ", subscribedAt: "2026-08-01T10:00:00.000Z" }]
  });

  await m20_reconcileSliceFieldsWrittenToGuilds.up(connection);
  await m20_reconcileSliceFieldsWrittenToGuilds.up(connection);

  const security = await connection.collection<RawSliceDoc>("guildSecurity").findOne({ _id: guildId });
  assert.deepEqual(security, { _id: guildId, threatProtectionEnabled: false, purgeAmount: 9 }, "comanda era ultima scriere, deci valoarea ei castiga");
  assert.equal((await getModerationState(moderation, guildId)).moderationWarnings?.length, 1);
  const youtube = await connection.collection<RawSliceDoc>("guildYoutubeState").findOne({ _id: guildId });
  assert.deepEqual(
    youtube,
    { _id: guildId, youtubeChannels: [{ channelId: "activ", subscribedAt: new Date("2026-08-01T10:00:00.000Z") }] },
    "la YouTube colectia dedicata era la zi, deci un canal dezabonat nu reapare"
  );
  assert.deepEqual(await connection.collection<RawSliceDoc>("guilds").findOne({ _id: guildId }), { _id: guildId, timezone: "UTC" });
});

test("baza de test se sterge si conexiunea se inchide", async () => {
  if (!await ready) return;
  await mongoose.connection.db?.dropDatabase();
  await mongoose.disconnect();
});
