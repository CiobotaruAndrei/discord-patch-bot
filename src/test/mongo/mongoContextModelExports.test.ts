import test from "node:test";
import assert from "node:assert/strict";

process.env.MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/itest-ctx-exports";
process.env.DISCORD_TOKEN = process.env.DISCORD_TOKEN || "test-token";
process.env.DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID || "test-client-id";

const { default: mongoose } = await import("mongoose");
const { mongoContext } = await import("../../app/runtimeComposition.js");

const EXPECTED_MODELS = [
  "GuildModel",
  "GuildSeenDiscountModel",
  "GuildSeenUpdateModel",
  "NotificationOutboxModel",
  "NotificationOutboxSentModel"
];

test("mongoContext expune toate modelele Mongo create de attachMongoModels", () => {
  for (const name of EXPECTED_MODELS) {
    assert.ok((mongoContext.collections as Record<string, unknown>)[name], `mongoContext trebuie sa expuna ${name}`);
  }
});

test("mongoContext expune NotificationOutboxSentModel (regresie: lipsea din exports -> outbox markSent/dedupe primeau undefined si crapau)", () => {
  assert.ok(mongoContext.collections.NotificationOutboxModel, "NotificationOutboxModel trebuie expus");
  assert.ok(mongoContext.collections.NotificationOutboxSentModel, "NotificationOutboxSentModel trebuie expus alaturi de NotificationOutboxModel");
});

test("fiecare colectie a botului trece prin reincercarile comune", () => {
  const collections = Object.values(mongoose.connection.collections);
  assert.ok(collections.length > 40);
  for (const collection of collections) {
    for (const operation of ["find", "insertOne", "updateOne", "deleteOne", "bulkWrite"]) {
      assert.ok(Object.hasOwn(collection, operation), `${collection.name}.${operation} nu are reincercari`);
    }
  }
});
