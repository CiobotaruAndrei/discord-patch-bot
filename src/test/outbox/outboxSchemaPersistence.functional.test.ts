import test from "node:test";
import assert from "node:assert/strict";

import { testMongoModels } from "../mongoModelsTestKit.js";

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

test("notificationOutbox: campurile necunoscute sunt eliminate de strict mode (confirma ca testul de mai sus e relevant)", () => {
  const OutboxModel = getOutboxModel();
  const doc = new OutboxModel({
    guildId: "g1", channelId: "c1", kind: "update", payload: {},
    somethingNotInSchema: "x"
  } as Record<string, unknown>);
  const obj = doc.toObject() as Record<string, unknown>;
  assert.equal(obj.somethingNotInSchema, undefined, "un camp nedeclarat e sters -> deci recoveryVerify trebuie declarat explicit");
});
