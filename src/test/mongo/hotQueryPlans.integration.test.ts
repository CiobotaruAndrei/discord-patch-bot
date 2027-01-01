import test, { after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { createOutboxRepository, countGuildQueuedJobs } from "../../features/notification-outbox/outboxRepository.js";
import { createSeenRepository } from "../../features/seen-items/seenRepository.js";
import { listOf, recordOf } from "../../shared/unknownValues.js";
import { testMongoModels } from "../mongoModelsTestKit.js";
import { textFrom } from "../../shared/plainValues.js";
import { requiredNumber } from "../requiredValues.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";
const FINISHED_JOBS = 2_000;
const WAITING_JOBS = 20;
const EXPLAINED = new Set(["find", "findAndModify", "aggregate"]);

const models = testMongoModels();
const issued: Array<Record<string, unknown>> = [];
let recording = false;

const ready = (async () => {
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: `discord-patch-bot-itest-plans-${process.pid}`, monitorCommands: true });
  } catch {
    return false;
  }
  mongoose.connection.getClient().on("commandStarted", event => {
    if (recording && EXPLAINED.has(event.commandName)) issued.push(recordOf(event.command));
  });
  await Promise.all([models.NotificationOutboxModel, models.GuildModel, models.GuildSeenUpdateModel].map(model => model.syncIndexes()));
  return true;
})();

after(async () => {
  if (await ready) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

function stagesOf(plan: unknown): string[] {
  const node = recordOf(plan);
  if (Object.keys(node).length === 0) return [];
  return [textFrom(node.stage), ...stagesOf(node.queryPlan), ...stagesOf(node.inputStage), ...listOf(node.inputStages).flatMap(stagesOf)];
}

async function plansOf(run: () => PromiseLike<unknown>): Promise<Array<{ stages: string[]; examined: number }>> {
  issued.length = 0;
  recording = true;
  try {
    await run();
  } finally {
    recording = false;
  }
  assert.ok(issued.length > 0, "interogarea reala a fost inregistrata");
  return Promise.all(issued.map(async command => {
    const explainable = Object.fromEntries(Object.entries(command).filter(([key]) => !["lsid", "$db", "txnNumber", "$clusterTime"].includes(key)));
    const answer = recordOf(await mongoose.connection.db?.command({ explain: explainable, verbosity: "executionStats" }));
    const source = answer.stages ? recordOf(recordOf(listOf(answer.stages)[0]).$cursor) : answer;
    return {
      stages: stagesOf(recordOf(source.queryPlanner).winningPlan),
      examined: requiredNumber(recordOf(source.executionStats).totalDocsExamined)
    };
  }));
}

function repository() {
  return createOutboxRepository({
    NotificationOutboxModel: models.NotificationOutboxModel,
    NotificationOutboxSentModel: models.NotificationOutboxSentModel,
    withMongoRetry: task => task(),
    logger: () => undefined
  });
}

test("Mongo real: coada nu reciteste istoricul mesajelor deja livrate", async t => {
  if (!await ready) { t.skip("MongoDB indisponibil"); return; }
  const now = new Date();
  const statuses = ["delivered", "dead-lettered", "dropped"];
  await models.NotificationOutboxModel.insertMany(Array.from({ length: FINISHED_JOBS + WAITING_JOBS }, (_, index) => ({
    guildId: `g${index % 10}`, channelId: `c${index % 10}`, kind: "update", payload: {}, attempts: 0, dedupeKey: `plan-${index}`,
    status: index < FINISHED_JOBS ? statuses[index % statuses.length] : "queued",
    createdAt: new Date(now.getTime() - (index + 1) * 1000), availableAt: new Date(now.getTime() - (index + 1) * 1000), statusChangedAt: now
  })));
  const outbox = repository();
  const queries: Record<string, () => PromiseLike<unknown>> = {
    preluare: () => outbox.claimNextJob(now, 60_000, "worker"),
    numarare: () => outbox.countQueued(),
    "numarare pe server": () => countGuildQueuedJobs(models.NotificationOutboxModel, "g1"),
    expirate: () => outbox.findStaleJobs(now, now, 50),
    "cel mai vechi": () => outbox.oldestJobAgeMs(now)
  };
  for (const [name, run] of Object.entries(queries)) {
    for (const { stages, examined } of await plansOf(run)) {
      assert.ok(!stages.includes("COLLSCAN"), `${name}: ${stages.join(" > ")}`);
      assert.ok(examined <= WAITING_JOBS * 4, `${name}: a citit ${examined} documente pentru ${WAITING_JOBS} mesaje in asteptare`);
    }
  }
});

test("Mongo real: update-urile vazute se citesc prin index", async t => {
  if (!await ready) { t.skip("MongoDB indisponibil"); return; }
  await models.GuildSeenUpdateModel.insertMany(Array.from({ length: 500 }, (_, index) => ({ guildId: `plan-${index % 50}`, gameKey: `joc-${index % 10}`, updateId: `u-${index}`, seenAt: new Date() })));
  const seen = createSeenRepository({
    adminAlert: async () => undefined,
    GuildModel: models.GuildModel,
    GuildSeenDiscountModel: models.GuildSeenDiscountModel,
    GuildSeenUpdateModel: models.GuildSeenUpdateModel,
    GuildSeenDlcModel: models.GuildSeenDlcModel,
    SEEN_PER_GAME_LIMIT: 20, DEALS_HISTORY_LIMIT: 300, OP_UPDATE_OPTS: {}
  });
  assert.deepEqual(
    await seen.loadSeenUpdates("plan-1", [{ gameKey: "joc-1", updateId: "u-1" }, { gameKey: "joc-1", updateId: "necunoscut" }]),
    [{ gameKey: "joc-1", updateId: "u-1" }]
  );
  for (const { stages, examined } of await plansOf(() => seen.loadSeenUpdates("plan-1", [{ gameKey: "joc-1", updateId: "u-1" }]))) {
    assert.ok(!stages.includes("COLLSCAN"), stages.join(" > "));
    assert.ok(examined <= 2, `a citit ${examined} documente`);
  }
});
