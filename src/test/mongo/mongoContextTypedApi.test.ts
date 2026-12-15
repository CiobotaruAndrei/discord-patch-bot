import test from "node:test";
import assert from "node:assert/strict";
import type { Model } from "mongoose";
import type { RoutedGuildWrites } from "../../infra/mongo/sliceRoutedGuildModel.js";
import { isRecord } from "../../shared/unknownValues.js";

process.env.MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/itest-mongo-ctx-api";
process.env.DISCORD_TOKEN = process.env.DISCORD_TOKEN || "test-token";
process.env.DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID || "test-client-id";

type Mod = typeof import("../../infra/mongo/mongoContext.js")["default"];
type Expect<T extends true> = T;

export type _GuildModelIsRoutedPort = Expect<Mod["GuildModel"] extends RoutedGuildWrites ? true : false>;
export type _GuildModelHasNoUnroutedBulkWrites = Expect<Extract<keyof Mod["GuildModel"], "updateMany" | "bulkWrite" | "deleteMany" | "replaceOne"> extends never ? true : false>;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type ModelDoc<M> = M extends Model<infer D> ? D : never;
export type _GuildModelNotAny = Expect<IsAny<Mod["GuildModel"]> extends false ? true : false>;
export type _OutboxDocNotAny = Expect<IsAny<ModelDoc<Mod["NotificationOutboxModel"]>> extends false ? true : false>;
export type _CacheSizeIsNumberFn = Expect<
  Mod["getGuildCacheSize"] extends () => number ? (number extends ReturnType<Mod["getGuildCacheSize"]> ? true : false) : false
>;
export type _OutboxPausedIsBoolPromiseFn = Expect<
  Mod["getOutboxPaused"] extends () => Promise<boolean> ? true : false
>;
export type _AdminAlertIsTyped = Expect<
  Mod["adminAlert"] extends (kind: string, title: string, body: unknown) => Promise<void> ? true : false
>;
export type _ActiveLocksIsMap = Expect<
  Mod["activeLocks"] extends Map<string, unknown> ? true : false
>;

const mongoContext = (await import("../../infra/mongo/mongoContext.js")).default;

const MODEL_KEYS = [
  "CircuitBreakerModel", "SystemModel", "JobLockModel", "AdminAlertCooldownModel",
  "FetchSnapshotModel", "GuildSeenDiscountModel", "GuildSeenUpdateModel", "NotificationOutboxModel",
  "NotificationOutboxSentModel", "NotificationHistoryModel", "FeedbackReportModel",
  "NotificationDeadLetterReplayModel"
];

const FUNCTION_KEYS = [
  "parseEnvNumber", "runConcurrent", "waitForMongoReady", "decodePendingDiscountSnapshot",
  "isTransientMongoError", "withMongoRetry", "saveFetchSnapshot", "loadFetchSnapshot",
  "loadDealsFetchSnapshots", "acquireDbLock", "renewDbLock", "releaseDbLock", "runMigrations",
  "getSystemTimes", "saveSystemTimes", "saveSystemTime", "getOutboxPaused", "setOutboxPaused",
  "getGuildSettings", "invalidateGuildCache", "cleanGuildCache", "getGuildCacheSize", "adminAlert",
  "getCurrencyConfig", "formatPrice", "getAbortSignal"
];

test("GuildModel e portul rutat pe felii: scrierile trec prin rutare, iar updateMany nu exista ca sa nu ocoleasca rutarea", () => {
  const guildModel: unknown = Reflect.get(mongoContext, "GuildModel");
  assert.ok(isRecord(guildModel), "GuildModel e un obiect");
  for (const method of ["updateOne", "findOneAndUpdate", "findOne", "countDocuments", "exists", "find", "findById"]) {
    assert.equal(typeof guildModel[method], "function", `GuildModel.${method}`);
  }
  assert.equal(guildModel.updateMany, undefined);
});

test("mongoContext expune cele 12 modele Mongoose ca obiecte/constructoare definite", () => {
  for (const key of MODEL_KEYS) {
    assert.notEqual((mongoContext as Record<string, unknown>)[key], undefined, `${key} definit`);
    assert.equal(typeof (mongoContext as Record<string, unknown>)[key], "function", `${key} e un model Mongoose (constructor)`);
  }
});

test("mongoContext expune toate cheile-functie tipate ca functii", () => {
  for (const key of FUNCTION_KEYS) {
    assert.equal(typeof (mongoContext as Record<string, unknown>)[key], "function", `mongoContext.${key} e functie`);
  }
});

test("mongoContext expune valorile non-functie cu shape-ul declarat", () => {
  assert.ok(mongoContext.activeLocks instanceof Map, "activeLocks e Map");
  assert.equal(typeof mongoContext.SchemaDriftError, "function", "SchemaDriftError e constructor de eroare");
  assert.ok(Array.isArray(mongoContext.ALL_MIGRATIONS), "ALL_MIGRATIONS e tablou");
  assert.equal(typeof mongoContext.SUPPORTED_CURRENCIES, "object", "SUPPORTED_CURRENCIES e un registry (obiect)");
  assert.ok(mongoContext.SUPPORTED_CURRENCIES && !Array.isArray(mongoContext.SUPPORTED_CURRENCIES), "SUPPORTED_CURRENCIES e obiect, nu tablou");
  assert.equal(typeof mongoContext.DEFAULT_CURRENCY, "string", "DEFAULT_CURRENCY e cod de moneda (string)");
  assert.equal(typeof mongoContext.getGuildCacheSize, "function", "getGuildCacheSize e functie");
  assert.equal(typeof (mongoContext.getGuildCacheSize as () => number)(), "number", "getGuildCacheSize() -> number");
});
