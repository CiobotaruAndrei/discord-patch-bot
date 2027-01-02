import { recordOf } from "../../shared/unknownValues.js";
import { requiredText } from "../requiredValues.js";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { createUnfinishedCommandsRuntime } from "../../app/runtime/unfinishedCommandsRuntime.js";
import { createModerationCaseRepository } from "../../features/moderation/moderationCaseRepository.js";
import { createModerationStore } from "../../features/moderation/moderationStore.js";
import { getModerationState } from "../../features/moderation/moderationStateReader.js";
import { sanctionIntentOf, type SanctionStep } from "../../features/moderation/sanctionIntent.js";
import { saveMute } from "../../features/moderation/sanctionRepository.js";
import { addWarning } from "../../features/moderation/warningRepository.js";
import { createCommandIntents } from "../../shared/unfinishedCommands.js";
import { createOperationJournal } from "../../shared/operationJournalEngine.js";
import { testMongoModels } from "../mongoModelsTestKit.js";
import { itemAt } from "../itemAt.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";
const MINUTE_MS = 60_000;
mongoose.set("updatePipeline", true);
const { GuildModel, GuildModerationModel, ModerationCaseModel, OperationJournalModel } = testMongoModels();
const ready = mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-unfinished" }).then(() => true, () => false);

const logs: string[] = [];
const logger = (level: string, _context: string, message: string): void => { logs.push(`${level} ${message}`); };
const store = createModerationStore(GuildModel, GuildModerationModel);
const cases = createModerationCaseRepository(ModerationCaseModel);
const recorded = createCommandIntents({ OperationJournalModel, logger });
const stopped = (): Promise<never> => Promise.reject(new Error("bot oprit"));

function unknownBan(): never {
  throw Object.assign(new Error("Unknown Ban"), { code: 10026 });
}

function discord(guildId: string, member: Record<string, unknown>, banned = false) {
  const messages: string[] = [];
  const guild = {
    id: guildId, name: "Serverul meu",
    members: { fetch: async () => member },
    bans: { fetch: async () => banned ? { reason: "spam" } : unknownBan(), remove: async () => undefined }
  };
  const client = {
    guilds: { cache: new Map([[guildId, guild]]) },
    channels: { fetch: async () => null },
    users: { send: async (_userId: string, payload: object) => { messages.push(requiredText(recordOf(payload).content)); } }
  };
  const settle = createUnfinishedCommandsRuntime({
    mongo: { GuildModel, GuildModerationModel, ModerationCaseModel, OperationJournalModel, logger, guildLanguages: { runLoaded: async (_guildId, work) => work(), run: (_guildId, work) => work() } },
    client
  });
  return { messages, settle };
}

async function interrupted(guildId: string, step: SanctionStep): Promise<void> {
  await assert.rejects(recorded("sanction", sanctionIntentOf({ guildId, userId: "u1", username: "ana", moderatorId: "m1" }, step), stopped));
  await OperationJournalModel.updateMany({ status: "pending" }, { $set: { updatedAt: new Date(Date.now() - 5 * MINUTE_MS) } });
}

function real(name: string, work: (guildId: string) => Promise<void>): void {
  test(`comenzi neterminate: ${name}`, async t => {
    if (!(await ready)) { t.skip("MongoDB indisponibil"); return; }
    logs.length = 0;
    await OperationJournalModel.deleteMany({});
    await work(`g-${name.length}-${Date.now()}`);
  });
}

real("timeout-ul pus pe Discord intra in lista, iar membrul este anuntat o singura data", async guildId => {
  const appliedAt = new Date();
  const expiresAt = new Date(appliedAt.getTime() + 60 * MINUTE_MS);
  const { messages, settle } = discord(guildId, { communicationDisabledUntilTimestamp: expiresAt.getTime() + 900 });
  for (let round = 0; round < 2; round += 1) {
    await interrupted(guildId, { sanction: "timeout", reason: "spam", appliedAt, expiresAt });
    assert.equal((await settle()).recovered, 1);
  }
  const timeouts = (await getModerationState(store, guildId)).moderationTimeouts;
  const saved = itemAt(timeouts, 0);
  assert.deepEqual([saved.userId, saved.expiresAt?.getTime(), timeouts.length], ["u1", expiresAt.getTime(), 1]);
  assert.equal(messages.length, 1);
});

real("timeout-ul care nu a ajuns pe Discord nu intra in lista, iar cel vechi ramane", async guildId => {
  const appliedAt = new Date();
  const before = { userId: "u1", username: "ana", moderatorId: "m1", appliedAt: new Date(appliedAt.getTime() - MINUTE_MS), expiresAt: new Date(appliedAt.getTime() + 20 * MINUTE_MS) };
  const { messages, settle } = discord(guildId, { communicationDisabledUntilTimestamp: before.expiresAt.getTime() });
  await interrupted(guildId, { sanction: "timeout", reason: "spam", appliedAt, expiresAt: new Date(appliedAt.getTime() + 60 * MINUTE_MS), previous: { kind: "mute", record: before } });
  await settle();
  const state = await getModerationState(store, guildId);
  assert.deepEqual([state.moderationTimeouts.length, state.moderationMutes.map(record => record.expiresAt?.getTime())], [0, [before.expiresAt.getTime()]]);
  assert.deepEqual(messages, []);
});

real("timeout-ul neaplicat, cerut la cateva secunde dupa un mute la fel de lung, lasa mute-ul", async guildId => {
  const appliedAt = new Date();
  const before = { userId: "u1", username: "ana", moderatorId: "m1", appliedAt: new Date(appliedAt.getTime() - 5_000), expiresAt: new Date(appliedAt.getTime() + 60 * MINUTE_MS - 5_000) };
  await saveMute(store, guildId, before);
  await interrupted(guildId, { sanction: "timeout", reason: "spam", appliedAt, expiresAt: new Date(appliedAt.getTime() + 60 * MINUTE_MS), previous: { kind: "mute", record: before } });
  await discord(guildId, { communicationDisabledUntilTimestamp: before.expiresAt.getTime() + 300 }).settle();
  const state = await getModerationState(store, guildId);
  assert.deepEqual([state.moderationTimeouts.length, state.moderationMutes.length], [0, 1]);
});

real("mute-ul pus la loc dupa o ridicare esuata revine in lista cu moderatorul lui", async guildId => {
  const now = Date.now();
  const before = { userId: "u1", username: "ana", moderatorId: "m2", appliedAt: new Date(now - MINUTE_MS), expiresAt: new Date(now + 60 * MINUTE_MS) };
  await interrupted(guildId, { sanction: "mute", reason: undefined, appliedAt: new Date(now), previous: { kind: "mute", record: before } });
  const { messages, settle } = discord(guildId, { communicationDisabledUntilTimestamp: before.expiresAt.getTime() + 300 });
  await settle();
  assert.deepEqual((await getModerationState(store, guildId)).moderationMutes.map(record => record.moderatorId), ["m2"]);
  assert.deepEqual(messages, []);
});

real("o comanda veche, neterminata, nu inlocuieste sanctiunea data dupa ea", async guildId => {
  const appliedAt = new Date(Date.now() - MINUTE_MS);
  const newer = { userId: "u1", username: "ana", moderatorId: "m2", appliedAt: new Date(), expiresAt: new Date(appliedAt.getTime() + 60 * MINUTE_MS) };
  const { messages, settle } = discord(guildId, { communicationDisabledUntilTimestamp: newer.expiresAt.getTime() });
  await saveMute(store, guildId, newer);
  await interrupted(guildId, { sanction: "mute", reason: "spam", appliedAt, expiresAt: newer.expiresAt });
  await settle();
  assert.deepEqual((await getModerationState(store, guildId)).moderationMutes.map(record => record.moderatorId), ["m2"]);
  assert.deepEqual(messages, []);
});

real("avertismentul salvat ramane, iar membrul afla de el o singura data", async guildId => {
  const { messages, settle } = discord(guildId, {});
  for (const [warningId, announced] of [["w1", false], ["w2", true]] as const) {
    const appliedAt = new Date();
    await addWarning(store, guildId, { warningId, userId: "u1", username: "ana", moderatorId: "m1", warnedAt: appliedAt });
    if (announced) await cases.open({ _id: `${guildId}-${warningId}`, guildId, guildName: "Serverul meu", userId: "u1", sanction: "warn", reason: "", appliedAt, expiresAt: null, warningId });
    await interrupted(guildId, { sanction: "warn", reason: undefined, appliedAt, warningId });
    await settle();
  }
  assert.deepEqual((await getModerationState(store, guildId)).moderationWarnings.map(record => record.warningId), ["w1", "w2"]);
  assert.equal(messages.length, 1);
  assert.equal((await cases.sanctionsOf("u1", 100)).filter(record => record.guildId === guildId && record.warningId === "w1").length, 1);
});

real("banul si kick-ul neaplicate nu raman inregistrate, cele aplicate raman", async guildId => {
  for (const [sanction, banned, joinedTimestamp, kept] of [["ban", false, 1, 0], ["ban", true, 1, 1], ["kick", false, 1, 1], ["kick", false, Date.now() + MINUTE_MS, 2]] as const) {
    const appliedAt = new Date();
    await cases.open({ _id: `${guildId}-${sanction}-${appliedAt.getTime()}-${kept}`, guildId, guildName: "Serverul meu", userId: "u1", sanction, reason: "", appliedAt, expiresAt: null, warningId: null });
    await interrupted(guildId, { sanction, reason: "spam", appliedAt });
    await discord(guildId, { joinedTimestamp }, banned).settle();
    assert.equal((await cases.sanctionsOf("u1", 100)).filter(record => record.guildId === guildId).length, kept, `${sanction} ${kept}`);
  }
});

real("banul neaplicat peste unul vechi nu scurteaza banul vechi", async guildId => {
  for (const [banReasonBefore, kept] of [["spam", 0], ["alt motiv", 1]] as const) {
    const appliedAt = new Date();
    await cases.open({ _id: `${guildId}-${kept}`, guildId, guildName: "Serverul meu", userId: "u1", sanction: "ban", reason: "", appliedAt, expiresAt: new Date(appliedAt.getTime() + MINUTE_MS), warningId: null });
    await interrupted(guildId, { sanction: "ban", reason: "spam", appliedAt, banReasonBefore });
    await discord(guildId, {}, true).settle();
    assert.equal((await cases.sanctionsOf("u1", 100)).filter(record => record.guildId === guildId).length, kept);
  }
});

real("un ban confirmat ramane inregistrat si cand motivul este acelasi cu al banului dinainte", async guildId => {
  const appliedAt = new Date();
  await cases.open({ _id: guildId, guildId, guildName: "Serverul meu", userId: "u1", sanction: "ban", reason: "", appliedAt, expiresAt: null, warningId: null });
  await cases.rememberBanReason(guildId, "spam");
  await interrupted(guildId, { sanction: "ban", reason: "spam", appliedAt, banReasonBefore: "spam" });
  await discord(guildId, {}, true).settle();
  assert.equal((await cases.sanctionsOf("u1", 100)).filter(record => record.guildId === guildId).length, 1);
});

real("contestatia acceptata isi termina ridicarea si anunta membrul", async guildId => {
  const lifted: unknown[] = [];
  const appliedAt = new Date();
  const expiresAt = new Date(appliedAt.getTime() + 60 * MINUTE_MS);
  const caseId = `${guildId}-case`;
  const { messages, settle } = discord(guildId, { communicationDisabledUntilTimestamp: expiresAt.getTime(), timeout: async (duration: unknown) => { lifted.push(duration); } });
  await interrupted(guildId, { sanction: "timeout", reason: "spam", appliedAt, expiresAt });
  await cases.open({ _id: caseId, guildId, guildName: "Serverul meu", userId: "u1", sanction: "timeout", reason: "spam", appliedAt, expiresAt, warningId: null });
  await settle();
  await cases.submitAppeal(caseId, "u1", "nu eu", new Date());
  await cases.decideAppeal(guildId, caseId, "accepted", "m1");
  await assert.rejects(recorded("appeal-lift", { guildId, caseId, moderatorId: "m1" }, stopped));
  await OperationJournalModel.updateMany({ status: "pending" }, { $set: { updatedAt: new Date(Date.now() - 5 * MINUTE_MS) } });
  await settle();
  assert.deepEqual(lifted, [null]);
  assert.match(messages.join("\n"), /a fost acceptata/);
});

real("o comanda terminata nu este reluata, iar jurnalul operatiilor interne nu atinge comenzile", async guildId => {
  const { settle } = discord(guildId, {});
  assert.equal(await recorded("sanction", sanctionIntentOf({ guildId, userId: "u1", username: "ana", moderatorId: "m1" }, { sanction: "kick", reason: undefined, appliedAt: new Date() }), async () => "gata"), "gata");
  assert.equal((await settle()).scanned, 0);
  await interrupted(guildId, { sanction: "kick", reason: undefined, appliedAt: new Date() });
  const internal = createOperationJournal({ JournalModel: OperationJournalModel, logger, executors: {}, schemaVersions: {} });
  assert.equal((await internal.recoverPending({ olderThanMs: 0, limit: 10 })).scanned, 0);
  assert.equal((await settle()).scanned, 1);
});

real("o comanda terminata, care nu s-a putut nota ca terminata, nu este desfacuta", async guildId => {
  const appliedAt = new Date();
  await cases.open({ _id: guildId, guildId, guildName: "Serverul meu", userId: "u1", sanction: "ban", reason: "", appliedAt, expiresAt: null, warningId: null });
  const answer = await recorded("sanction", sanctionIntentOf({ guildId, userId: "u1", username: "ana", moderatorId: "m1" }, { sanction: "ban", reason: "spam", appliedAt, banReasonBefore: "spam" }), async () => {
    mock.method(OperationJournalModel, "updateOne", async () => { throw new Error("Mongo indisponibil"); });
    return "banat";
  });
  mock.restoreAll();
  assert.equal(answer, "banat");
  const waited = () => OperationJournalModel.updateMany({}, { $set: { lockedUntil: new Date(0), updatedAt: new Date(Date.now() - 5 * MINUTE_MS) } });
  await waited();
  mock.method(OperationJournalModel, "updateOne", async () => { throw new Error("Mongo indisponibil"); });
  await discord(guildId, {}, true).settle().catch(() => null);
  mock.restoreAll();
  await waited();
  assert.equal((await discord(guildId, {}, true).settle()).recovered, 1);
  assert.equal((await cases.sanctionsOf("u1", 100)).filter(record => record.guildId === guildId).length, 1);
});

test("daca intentia nu poate fi notata, comanda se executa oricum", async () => {
  const unavailable = async (): Promise<never> => { throw new Error("Mongo indisponibil"); };
  const withoutJournal = createCommandIntents({
    logger,
    OperationJournalModel: {
      findOne: () => ({ lean: unavailable }), findOneAndUpdate: () => ({ lean: unavailable }), updateOne: unavailable,
      find: () => ({ sort: () => ({ limit: () => ({ lean: unavailable }) }) })
    }
  });
  assert.equal(await withoutJournal("channel-lock", { guildId: "g", channelId: "c", command: "lock-channel", previousState: "inherit", stateBefore: "inherit" }, async () => "blocat"), "blocat");
});

test.after(async () => {
  if (await ready) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
