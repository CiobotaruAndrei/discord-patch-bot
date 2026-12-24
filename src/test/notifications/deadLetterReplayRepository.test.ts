import test from "node:test";
import assert from "node:assert/strict";
import { valueAt } from "../recordedValuePath.js";

import { createDeadLetterReplayRepository, isReplayableReason } from "../../features/notifications/deadLetterReplayRepository.js";

const passthroughRetry = <T>(fn: () => Promise<T>): Promise<T> => fn();
const noopLogger = () => undefined;

function makeModel() {
  const created: Array<Record<string, unknown>> = [];
  const upserts: Array<{ filter: unknown; update: unknown; opts: unknown }> = [];
  const model = {
    create: async (doc: Record<string, unknown>) => { created.push(doc); return doc; },
    updateOne: async (filter: unknown, update: unknown, opts: unknown) => { upserts.push({ filter, update, opts }); return { upsertedCount: 1 }; },
  };
  return { model, created, upserts };
}

test("isReplayableReason: reia esecurile reale, refuza delivered-marksent-failed si gol", () => {
  assert.equal(isReplayableReason("permanent"), true);
  assert.equal(isReplayableReason("max-attempts"), true);
  assert.equal(isReplayableReason("expired-near-ttl"), true);
  assert.equal(isReplayableReason("delivered-marksent-failed"), false);
  assert.equal(isReplayableReason(""), false);
});

test("recordPayload cu dedupeKey face upsert (dedup); fara dedupeKey face create", async () => {
  const { model, created, upserts } = makeModel();
  const repo = createDeadLetterReplayRepository({ NotificationDeadLetterReplayModel: model, withMongoRetry: passthroughRetry, logger: noopLogger });

  await repo.recordPayload({ guildId: "g1", kind: "update", channelId: "c1", payload: { embeds: [{ title: "X" }] }, dedupeKey: "dk1", recoveryVerify: true, reason: "permanent", itemId: "i1" });
  assert.equal(upserts.length, 1, "dedupeKey non-gol -> upsert (nu duplica la re-record)");
  assert.deepEqual(upserts[0].filter, { guildId: "g1", dedupeKey: "dk1" });
  assert.deepEqual(upserts[0].opts, { upsert: true });
  const update = upserts[0].update;
  assert.ok(valueAt(update, "$set", "updatedAt") instanceof Date, "updatedAt e in $set -> TTL se reimprospateaza la re-record");
  assert.ok(valueAt(update, "$setOnInsert", "createdAt") instanceof Date, "createdAt doar la insert (nu se reseteaza)");
  assert.equal(created.length, 0);

  await repo.recordPayload({ guildId: "g1", kind: "update", channelId: "c1", payload: { content: "no-key" }, reason: "max-attempts" });
  assert.equal(created.length, 1, "fara dedupeKey -> create");
  assert.ok((created[0].createdAt instanceof Date) && (created[0].updatedAt instanceof Date), "create seteaza ambele timestampuri");
});

test("recordPayload persista history-ul", async () => {
  const { model, created } = makeModel();
  const repo = createDeadLetterReplayRepository({ NotificationDeadLetterReplayModel: model, withMongoRetry: passthroughRetry, logger: noopLogger });

  await repo.recordPayload({
    guildId: "g1", kind: "update", channelId: "c1", payload: { content: "x" }, reason: "max-attempts",
    history: [{ kind: "update", gameKey: "cs2", title: "Update CS2", link: "https://patch", itemId: "u-1" }]
  });
  assert.deepEqual(created[0].history, [{ kind: "update", gameKey: "cs2", title: "Update CS2", link: "https://patch", itemId: "u-1" }], "history-ul e persistat in payload-ul de replay");

});

test("recordPayload sare peste motive ne-replayabile / fara payload / fara canal", async () => {
  const { model, created, upserts } = makeModel();
  const repo = createDeadLetterReplayRepository({ NotificationDeadLetterReplayModel: model, withMongoRetry: passthroughRetry, logger: noopLogger });
  await repo.recordPayload({ guildId: "g1", kind: "update", channelId: "c1", payload: { a: 1 }, dedupeKey: "d", reason: "delivered-marksent-failed" });
  await repo.recordPayload({ guildId: "g1", kind: "update", channelId: "c1", payload: null, dedupeKey: "d", reason: "permanent" });
  await repo.recordPayload({ guildId: "g1", kind: "update", channelId: "", payload: { a: 1 }, dedupeKey: "d", reason: "permanent" });
  assert.equal(created.length + upserts.length, 0, "niciuna nu scrie");
});
