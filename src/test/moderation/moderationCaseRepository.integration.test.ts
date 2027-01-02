import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import { createModerationCaseRepository, type NewModerationCase } from "../../features/moderation/moderationCaseRepository.js";
import { createPersonalPriceAlertRepository } from "../../features/personal-alerts/personalPriceAlertRepository.js";
import { testMongoModels } from "../mongoModelsTestKit.js";
import { itemAt } from "../itemAt.js";

const uri = process.env.MONGO_TEST_URI || "mongodb://127.0.0.1:27017";
const DAY_MS = 86_400_000;
const NOW = new Date("2026-12-28T12:00:00Z");

async function withDatabase(t: { skip: (reason: string) => void }, run: (models: ReturnType<typeof testMongoModels>) => Promise<void>): Promise<void> {
  try {
    await mongoose.connect(uri, { dbName: `itest-cazuri-${process.pid}-${Date.now()}`, serverSelectionTimeoutMS: 1500, autoIndex: false });
  } catch {
    t.skip("MongoDB local indisponibil");
    return;
  }
  try {
    await run(testMongoModels());
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}

function ban(id: string, overrides: Partial<NewModerationCase> = {}): NewModerationCase {
  return { _id: id, guildId: "g1", guildName: "Serverul meu", userId: "u1", sanction: "ban", reason: "spam", appliedAt: NOW, expiresAt: null, warningId: null, ...overrides };
}

test("sanctiunile, motivul lor si contestatiile se pastreaza 180 de zile in baza de date reala", async t => {
  await withDatabase(t, async ({ ModerationCaseModel }) => {
    const cases = createModerationCaseRepository(ModerationCaseModel);
    await cases.open(ban("temporar", { expiresAt: new Date(NOW.getTime() - 1000), appliedAt: new Date(NOW.getTime() - DAY_MS) }));
    await cases.open(ban("avertisment", { sanction: "warn", userId: "u2" }));

    const stored = await ModerationCaseModel.findById("avertisment").lean();
    assert.equal(stored?.reason, "spam");
    assert.equal(stored?.purgeAt.getTime(), NOW.getTime() + 180 * DAY_MS);
    assert.deepEqual((await cases.dueBans(NOW, 10)).map(record => record._id), ["temporar"], "doar ban-ul cu termen trecut se ridica");
    await cases.cancelPlannedUnbans("g1", "u1");
    assert.deepEqual(await cases.dueBans(NOW, 10), []);

    assert.equal(await cases.submitAppeal("avertisment", "altcineva", "nu eu", NOW), false);
    assert.deepEqual([await cases.submitAppeal("avertisment", "u2", "nu eu", NOW), await cases.submitAppeal("avertisment", "u2", "iar", NOW)], [true, false]);
    assert.deepEqual((await cases.appealsOf("g1", "pending", 10)).map(record => record.appealText), ["nu eu"]);
    assert.deepEqual(await cases.appealsOf("g2", "pending", 10), [], "contestatia nu apare pe alt server");
    assert.deepEqual([await cases.decideAppeal("g2", "avertisment", "accepted", "m1"), await cases.decideAppeal("g1", "avertisment", "accepted", "m1"), await cases.decideAppeal("g1", "avertisment", "rejected", "m2")], [false, true, false]);
  });
});

test("cautarea ban-urilor expirate si a contestatiilor foloseste indexurile dedicate", async t => {
  await withDatabase(t, async ({ ModerationCaseModel }) => {
    await ModerationCaseModel.createIndexes();
    const planOf = async (filter: Record<string, unknown>, sort: Record<string, 1 | -1>) => JSON.stringify(await ModerationCaseModel.find(filter).sort(sort).explain("queryPlanner"));
    assert.match(await planOf({ liftAt: { $type: "date", $lte: NOW } }, { liftAt: 1 }), /"indexName":"liftAt_1"/);
    assert.match(await planOf({ guildId: "g1", appealedAt: { $type: "date" }, appealStatus: "pending" }, { appealedAt: 1 }), /"indexName":"guildId_1_appealedAt_-1"/);
  });
});

test("alertele personale se salveaza, se opresc si se reiau in baza de date reala", async t => {
  await withDatabase(t, async ({ PersonalPriceAlertModel }) => {
    const alerts = createPersonalPriceAlertRepository(PersonalPriceAlertModel);
    const save = (userId: string, name: string, threshold: number) => alerts.save({ userId, game: { name, appId: "" }, threshold, currency: "EUR", language: "en" });
    await save("u1", "Portal", 5);
    await save("u1", "Portal", 3);
    await save("u2", "Portal", 4);
    assert.deepEqual((await alerts.ofUser("u1")).map(alert => [alert.threshold, alert.language]), [[3, "en"]], "acelasi joc isi schimba pretul");
    await alerts.pause("u1");
    assert.deepEqual((await alerts.active()).map(alert => alert.userId), ["u2"]);
    await save("u1", "Hades", 5);
    assert.equal((await alerts.active()).length, 3);
    assert.deepEqual([await alerts.remove("u2", "hades"), await alerts.remove("u1", "hades")], [false, true]);
    const first = itemAt(await alerts.ofUser("u1"), 0);
    await save("u1", "Portal", 2);
    await alerts.finish(first);
    assert.equal((await alerts.ofUser("u1")).length, 1, "o alerta schimbata intre timp nu este stearsa de livrarea celei vechi");
  });
});
