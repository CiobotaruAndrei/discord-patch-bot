import test from "node:test";
import assert from "node:assert/strict";
import { createOutboxRuntime, DeliverResult } from "../../features/notification-outbox/notificationOutbox.js";

import mongoose from "mongoose";
import { testMongoModels } from "../mongoModelsTestKit.js";
import { requiredText } from "../requiredValues.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

function getModels() {
  const models = testMongoModels();
  return { outbox: models.NotificationOutboxModel, sent: models.NotificationOutboxSentModel };
}

let connected = false;
const ready = (async () => {
  try {
    await mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 2000, dbName: "discord-patch-bot-itest-multiinstance" });
    connected = true;
  } catch {
    connected = false;
  }
})();

test("real Mongo: canalele se dreneaza in paralel, iar in fiecare canal ordinea ramane cea din coada", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil (porneste un Mongo si seteaza MONGO_URI)"); return; }
  const { outbox, sent } = getModels();
  const marker = `itest-lanes-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const channels = ["c1", "c2", "c3"].map(name => `${marker}-${name}`);
  try {
    await outbox.deleteMany({});
    for (const channelId of channels) {
      for (let i = 0; i < 4; i++) {
        const at = new Date(Date.now() - 60_000 + i * 1000);
        await outbox.create({
          guildId: marker, channelId, kind: "update", payload: { i },
          attempts: 0, dedupeKey: `${channelId}-${i}`, createdAt: at, availableAt: at
        });
      }
    }
    const runtime = createOutboxRuntime({
      NotificationOutboxModel: outbox,
      NotificationOutboxSentModel: sent,
      withMongoRetry: async <T>(fn: () => Promise<T>) => fn(),
      logger: () => undefined
    });
    const delivered: string[] = [];
    let running = 0;
    let peak = 0;
    const result = await runtime.drainOutbox({
      isStillSubscribed: async () => true,
      deliver: async (job): Promise<DeliverResult> => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise<void>(resolve => setTimeout(resolve, 40));
        running -= 1;
        delivered.push(requiredText(job.dedupeKey));
        return { ok: true };
      },
      recordDeadLetter: async () => undefined,
      maxAttempts: 5, backoffMs: 1000, limit: 50, channelConcurrency: 3
    });
    assert.equal(result.sent, 12);
    assert.ok(peak > 1 && peak <= 3, `livrari simultane: ${peak}`);
    for (const channelId of channels) {
      assert.deepEqual(delivered.filter(key => key.startsWith(channelId)), [0, 1, 2, 3].map(i => `${channelId}-${i}`));
    }
  } finally {
    await outbox.deleteMany({ guildId: marker });
    await sent.deleteMany({ dedupeKey: { $regex: `^${marker}` } });
  }
});

test("real Mongo: doi workeri care drenaza simultan NU livreaza acelasi job de doua ori (lease atomic)", async (t) => {
  await ready;
  if (!connected) { t.skip("MongoDB indisponibil (porneste un Mongo si seteaza MONGO_URI)"); return; }
  const { outbox, sent } = getModels();
  const marker = `itest-multi-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const jobCount = 25;
  try {
    await outbox.syncIndexes();
    const past = new Date(Date.now() - 1000);
    for (let i = 0; i < jobCount; i++) {
      await outbox.create({
        guildId: marker, channelId: "c1", kind: "update", payload: { i },
        attempts: 0, dedupeKey: `${marker}-${i}`, createdAt: past, availableAt: past
      });
    }

    const runtime = createOutboxRuntime({
      NotificationOutboxModel: outbox,
      NotificationOutboxSentModel: sent,
      withMongoRetry: async <T>(fn: () => Promise<T>) => fn(),
      logger: () => undefined
    });

    const deliveredCounts = new Map<string, number>();
    let totalDelivered = 0;
    const deliver = async (job: { dedupeKey?: string | null }): Promise<DeliverResult> => {
      const key = requiredText(job.dedupeKey);
      deliveredCounts.set(key, (deliveredCounts.get(key) || 0) + 1);
      totalDelivered++;
      return { ok: true };
    };
    const baseOptions = { deliver, recordDeadLetter: async () => undefined, maxAttempts: 5, backoffMs: 1000, limit: jobCount };

    const [a, b] = await Promise.all([
      runtime.drainOutbox({ isStillSubscribed: async () => true, ...baseOptions, workerId: "instance-A" }),
      runtime.drainOutbox({ isStillSubscribed: async () => true, ...baseOptions, workerId: "instance-B" })
    ]);

    assert.equal(totalDelivered, jobCount, "fiecare job livrat exact o data, in total");
    for (const [key, count] of deliveredCounts) {
      assert.equal(count, 1, `jobul ${key} a fost livrat o singura data (fara duplicat de la al doilea worker)`);
    }
    assert.equal(deliveredCounts.size, jobCount, "toate joburile au fost livrate");
    assert.equal(a.sent + b.sent, jobCount, "suma livrarilor celor doi workeri = numarul de joburi");
    assert.equal(await outbox.countDocuments({ guildId: marker, status: { $nin: ["delivered", "dead-lettered", "dropped"] } }), 0, "coada activa e goala dupa drenare (docurile finalizate raman pana la TTL)");
  } finally {
    await outbox.deleteMany({ guildId: marker });
    const sentModel = sent as { deleteMany: (filter: Record<string, unknown>) => Promise<unknown> };
    for (let i = 0; i < jobCount; i++) await sentModel.deleteMany({ dedupeKey: `${marker}-${i}` }).catch(() => undefined);
  }
});

test("real Mongo: inchide conexiunea de test", async (t) => {
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  await mongoose.disconnect();
});
