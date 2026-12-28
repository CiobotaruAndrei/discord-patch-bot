import test from "node:test";
import assert from "node:assert/strict";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";
import type { GuildConfigWriteResult } from "../../features/guild-config/guildConfigRepository.js";
import type { MongoWriteResult } from "../../features/command-handlers/subscriptionCommandContracts.js";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Expect<T extends true> = T;

export type _GuildConfigWriteResultIsShared = Expect<Same<GuildConfigWriteResult, WriteCounts>>;
export type _SubscriptionWriteResultIsShared = Expect<Same<MongoWriteResult, WriteCounts>>;

test("WriteCounts: contract comun de rezultat de scriere Mongo, reutilizat (nu mai duplicat inline)", () => {
  const full: WriteCounts = { matchedCount: 1, modifiedCount: 1 };
  assert.equal(full.matchedCount, 1);
  assert.equal(full.modifiedCount, 1);
  const empty: WriteCounts = {};
  assert.deepEqual(empty, {}, "ambele campuri sunt optionale");
  assert.equal(true, true, "aserțiile de tip _*IsShared sunt compile-time: tsc pica daca vreun contract de scriere re-diverge de WriteCounts");
});
