import test from "node:test";
import { createGuildSettingsEventBus } from "../../infra/mongo/guildSettingsEventBus.js";
import assert from "node:assert/strict";
import { createOutboxRuntime, DeliverResult } from "../../features/notifications/notificationOutbox.js";
import type { Model } from "mongoose";

import mongoose from "mongoose";
import attachMongoModels from "../../infra/mongo/models.js";
import type { MongoModelsContext } from "../../infra/mongo/models.js";

const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/discord-patch-bot-itest";

type OutboxModel = Model<Record<string, unknown>>;

function getModels(): { outbox: OutboxModel; sent: OutboxModel } {
  let outbox: unknown;
  let sent: unknown;
  try {
    const target: Record<string, unknown> = {
      mongoose,
      guildSettingsBus: createGuildSettingsEventBus(),
      SUPPORTED_CURRENCIES: { USD: {} },
      DEFAULT_CURRENCY: "USD",
      ONE_DAY_MS: 86_400_000,
      env: { GUILD_SEEN_DISCOUNT_TTL_DAYS: 60, NOTIFICATION_OUTBOX_SENT_TTL_HOURS: 24, NOTIFICATION_HISTORY_TTL_DAYS: 30, FEEDBACK_REPORT_TTL_DAYS: 90, NOTIFICATION_DEAD_LETTER_REPLAY_TTL_DAYS: 7 }
    };
    Object.assign(target, attachMongoModels.buildFrom(target as MongoModelsContext));
    outbox = target.NotificationOutboxModel;
    sent = target.NotificationOutboxSentModel;
  } catch {  }
  return {
    outbox: (outbox ?? mongoose.model("NotificationOutbox")) as OutboxModel,
    sent: (sent ?? mongoose.model("NotificationOutboxSent")) as OutboxModel
  };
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
      deliver: async (job): Promise<DeliverResult> => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise<void>(resolve => setTimeout(resolve, 40));
        running -= 1;
        delivered.push(String(job.dedupeKey));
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
    const deliver = async (job: { dedupeKey?: string }): Promise<DeliverResult> => {
      const key = String(job.dedupeKey);
      deliveredCounts.set(key, (deliveredCounts.get(key) || 0) + 1);
      totalDelivered++;
      return { ok: true };
    };
    const baseOptions = { deliver, recordDeadLetter: async () => undefined, maxAttempts: 5, backoffMs: 1000, limit: jobCount };

    const [a, b] = await Promise.all([
      runtime.drainOutbox({ ...baseOptions, workerId: "instance-A" }),
      runtime.drainOutbox({ ...baseOptions, workerId: "instance-B" })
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
    const sentModel = sent as { deleteMany(filter: Record<string, unknown>): Promise<unknown> };
    for (let i = 0; i < jobCount; i++) await sentModel.deleteMany({ dedupeKey: `${marker}-${i}` }).catch(() => undefined);
  }
});

test("real Mongo: inchide conexiunea de test", async (t) => {
  if (!connected) { t.skip("MongoDB indisponibil"); return; }
  await mongoose.disconnect();
});
