import test from "node:test";
import assert from "node:assert/strict";
import type { Model } from "mongoose";
import type { RoutedGuildWrites } from "../../infra/mongo/sliceRoutedGuildModel.js";
import { isRecord, recordOf } from "../../shared/unknownValues.js";

process.env.MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/itest-mongo-ctx-api";
process.env.DISCORD_TOKEN = process.env.DISCORD_TOKEN || "test-token";
process.env.DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID || "test-client-id";

type Mod = import("../../infra/mongo/mongoContext.js").MongoContext;
type Expect<T extends true> = T;

export type _GuildModelIsRoutedPort = Expect<Mod["collections"]["GuildModel"] extends RoutedGuildWrites ? true : false>;
export type _GuildModelHasNoUnroutedBulkWrites = Expect<Extract<keyof Mod["collections"]["GuildModel"], "updateMany" | "bulkWrite" | "deleteMany" | "replaceOne"> extends never ? true : false>;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type ModelDoc<M> = M extends Model<infer D> ? D : never;
export type _GuildModelNotAny = Expect<IsAny<Mod["collections"]["GuildModel"]> extends false ? true : false>;
export type _OutboxDocNotAny = Expect<IsAny<ModelDoc<Mod["collections"]["NotificationOutboxModel"]>> extends false ? true : false>;
export type _CacheSizeIsNumberFn = Expect<
  Mod["guildCache"]["getGuildCacheSize"] extends () => number ? (number extends ReturnType<Mod["guildCache"]["getGuildCacheSize"]> ? true : false) : false
>;
export type _OutboxPausedIsBoolPromiseFn = Expect<
  Mod["systemState"]["getOutboxPaused"] extends () => Promise<boolean> ? true : false
>;
export type _ActiveLocksIsMap = Expect<
  Mod["locks"]["activeLocks"] extends Map<string, unknown> ? true : false
>;

const { mongoContext } = await import("../../app/runtimeComposition.js");

const MODEL_KEYS = [
  "GuildSeenDiscountModel", "GuildSeenUpdateModel", "NotificationOutboxModel",
  "NotificationOutboxSentModel"
];

const FUNCTION_KEYS = {
  connection: ["waitForMongoReady", "withMongoRetry"],
  locks: ["acquireDbLock", "renewDbLock", "releaseDbLock"],
  migrations: ["runMigrations"],
  snapshots: ["saveFetchSnapshot", "loadFetchSnapshot", "loadDealsFetchSnapshots"],
  sources: ["CircuitBreakerModel", "loadSourceHealth"],
  systemState: ["getSystemTimes", "saveSystemTime", "getOutboxPaused", "setOutboxPaused", "saveSourceAnswer", "loadSourceActivity"],
  guildCache: ["getGuildSettings", "invalidateGuildCache", "cleanGuildCache", "getGuildCacheSize"]
} as const;

test("GuildModel e portul rutat pe felii: scrierile trec prin rutare, iar updateMany nu exista ca sa nu ocoleasca rutarea", () => {
  const guildModel: unknown = mongoContext.collections.GuildModel;
  assert.ok(isRecord(guildModel), "GuildModel e un obiect");
  for (const method of ["updateOne", "findOneAndUpdate", "findOne", "countDocuments", "exists", "find", "findById"]) {
    assert.equal(typeof guildModel[method], "function", `GuildModel.${method}`);
  }
  assert.equal(guildModel.updateMany, undefined);
});

test("mongoContext expune colectiile Mongoose ca obiecte/constructoare definite", () => {
  for (const key of MODEL_KEYS) {
    assert.notEqual((mongoContext.collections as Record<string, unknown>)[key], undefined, `${key} definit`);
    assert.equal(typeof (mongoContext.collections as Record<string, unknown>)[key], "function", `${key} e un model Mongoose (constructor)`);
  }
});

test("mongoContext expune toate cheile-functie tipate ca functii", () => {
  for (const [group, keys] of Object.entries(FUNCTION_KEYS)) {
    const services = recordOf(recordOf(mongoContext)[group]);
    for (const key of keys) assert.equal(typeof services[key], "function", `${group}.${key} e functie`);
  }
});

test("mongoContext expune valorile non-functie cu shape-ul declarat", () => {
  assert.ok(mongoContext.locks.activeLocks instanceof Map, "activeLocks e Map");
  assert.equal(mongoContext.guildCache.getGuildCacheSize(), 0);
});
