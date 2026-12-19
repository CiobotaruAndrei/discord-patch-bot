import test from "node:test";
import assert from "node:assert/strict";

import { testMongoModels } from "../mongoModelsTestKit.js";
import { m22_scopeOutboxDedupeIndexToActive } from "../../infra/mongo/migrations/m22_scopeOutboxDedupeIndexToActive.js";

function getOutboxModel() {
  return testMongoModels().NotificationOutboxModel;
}

test("notificationOutbox: schema persista recoveryVerify / dedupeKey / deliveries (strict mode nu le sterge)", () => {
  const OutboxModel = getOutboxModel();
  const doc = new OutboxModel({
    guildId: "g1",
    channelId: "c1",
    kind: "update",
    payload: { x: 1 },
    dedupeKey: "k-1",
    deliveries: 2,
    recoveryVerify: true,
    history: [{ kind: "update", gameKey: "cs2", title: "Patch", link: "https://example.com", itemId: "u-77" }]
  });
  const obj = doc.toObject();
  assert.equal(obj.recoveryVerify, true, "recoveryVerify trebuie declarat in schema, altfel strict mode il sterge la salvare");
  assert.equal(obj.dedupeKey, "k-1", "dedupeKey persistat");
  assert.equal(obj.deliveries, 2, "deliveries persistat");
  assert.deepEqual(obj.history, [{ kind: "update", gameKey: "cs2", title: "Patch", link: "https://example.com", itemId: "u-77" }],
    "history (inclusiv itemId, pentru dedup-ul /history) trebuie declarat in schema, altfel jobul pierde istoricul la enqueue");
});

test("notificationOutbox: TTL-ul createdAt exclude delivered-pending", () => {
  const OutboxModel = getOutboxModel();
  const ttl = OutboxModel.schema.indexes().find(([keys, options]) => keys.createdAt === 1 && typeof options.expireAfterSeconds === "number");
  assert.ok(ttl, "exista TTL pentru joburile active expirabile");
  assert.deepEqual(ttl?.[1].partialFilterExpression, { status: { $in: ["queued", "leased"] } });
});

test("notificationOutbox: indexul unic dedupeKey este partial doar pe statusurile active", () => {
  const OutboxModel = getOutboxModel();
  const dedupe = OutboxModel.schema.indexes().find(([keys]) => keys.dedupeKey === 1);
  assert.ok(dedupe, "exista indexul dedupeKey");
  assert.equal(dedupe?.[1].unique, true);
  assert.deepEqual(dedupe?.[1].partialFilterExpression, {
    dedupeKey: { $gt: "" },
    status: { $in: ["queued", "leased", "delivered-pending", "delivered"] }
  });
});

test("m22 inlocuieste indexul legacy dedupeKey_1 cu index partial activ si ramane idempotenta", async () => {
  const dropped: string[] = [];
  const created: Array<{ spec: unknown; options?: Record<string, unknown> }> = [];
  const legacyDb = {
    collection: () => ({
      findOne: async () => null,
      find: () => ({ [Symbol.asyncIterator]: async function* () {} }),
      updateOne: async () => undefined,
      updateMany: async () => undefined,
      bulkWrite: async () => undefined,
      indexes: async () => [{ name: "dedupeKey_1" }],
      dropIndex: async (name: string) => { dropped.push(name); },
      createIndex: async (spec: unknown, options?: Record<string, unknown>) => { created.push({ spec, options }); }
    })
  };
  await m22_scopeOutboxDedupeIndexToActive.up(legacyDb);
  assert.deepEqual(dropped, ["dedupeKey_1"]);
  assert.equal(created.length, 1);
  assert.deepEqual(created[0]?.options?.partialFilterExpression, {
    dedupeKey: { $gt: "" },
    status: { $in: ["queued", "leased", "delivered-pending", "delivered"] }
  });

  const alreadyScopedDb = {
    collection: () => ({
      findOne: async () => null,
      find: () => ({ [Symbol.asyncIterator]: async function* () {} }),
      updateOne: async () => undefined,
      updateMany: async () => undefined,
      bulkWrite: async () => undefined,
      indexes: async () => [{ name: "dedupeKey_1", partialFilterExpression: { dedupeKey: { $gt: "" }, status: { $in: ["queued", "leased", "delivered-pending", "delivered"] } } }],
      dropIndex: async () => { throw new Error("nu trebuie sters cand e deja partial"); },
      createIndex: async () => { throw new Error("nu trebuie recreat cand e deja partial"); }
    })
  };
  await m22_scopeOutboxDedupeIndexToActive.up(alreadyScopedDb);
});

test("notificationOutbox: campurile necunoscute sunt eliminate de strict mode (confirma ca testul de mai sus e relevant)", () => {
  const OutboxModel = getOutboxModel();
  const doc = new OutboxModel({
    guildId: "g1", channelId: "c1", kind: "update", payload: {},
    somethingNotInSchema: "x"
  } as Record<string, unknown>);
  const obj = doc.toObject() as Record<string, unknown>;
  assert.equal(obj.somethingNotInSchema, undefined, "un camp nedeclarat e sters -> deci recoveryVerify trebuie declarat explicit");
});
