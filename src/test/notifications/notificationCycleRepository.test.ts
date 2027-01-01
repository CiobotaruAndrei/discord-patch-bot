import test from "node:test";
import assert from "node:assert/strict";
import { valueAt } from "../recordedValuePath.js";

import { persistGuildCycleState } from "../../features/notification-cycle/notificationCycleRepository.js";
import { saveDiscountQueue, saveUpdateQueue } from "../../features/subscriptions/subscriptionStateRepository.js";
import { buildDeadLetterEntry } from "../../features/dead-letters/deadLetter.js";
import type { GuildDeadLetterRecord } from "../../features/dead-letters/deadLetterRepository.js";
import { itemAt } from "../itemAt.js";

function makeModels(matchedCount: number) {
  const writes: Array<{ filter: Record<string, unknown>; update: unknown }> = [];
  const deadLetterDocs: GuildDeadLetterRecord[] = [];
  const GuildModel = {
    updateOne: async (filter: Record<string, unknown>, update: unknown) => {
      writes.push({ filter, update });
      return { matchedCount, modifiedCount: matchedCount };
    }
  };
  const GuildDeadLetterModel = {
    insertMany: async (docs: GuildDeadLetterRecord[]) => { for (const doc of docs) deadLetterDocs.push(doc); return docs; },
    find: () => { const chain = { sort: () => chain, skip: () => chain, limit: () => chain, lean: async () => [] }; return chain; },
    deleteMany: async () => ({ deletedCount: 0 })
  };
  return { GuildModel, GuildDeadLetterModel, writes, deadLetterDocs };
}

const ENTRY = buildDeadLetterEntry({ kind: "update", itemId: "u-1", reason: "max-attempts", attempts: 5 });

test("persistGuildCycleState scrie $set pe filtrul de abonare si inregistreaza dead-letter-ele doar dupa un match", async () => {
  const { GuildModel, GuildDeadLetterModel, writes, deadLetterDocs } = makeModels(1);

  await persistGuildCycleState(GuildDeadLetterModel, "guild-1",
    () => saveUpdateQueue(GuildModel, "guild-1", "chan-1", { pendingUpdates: {} }), [ENTRY]);

  assert.equal(writes.length, 1);
  assert.deepEqual(itemAt(writes, 0).filter, { _id: "guild-1", subscribed: true, notificationChannelId: "chan-1" });
  assert.deepEqual(itemAt(writes, 0).update, { $set: { pendingUpdates: {} } });
  assert.equal(deadLetterDocs.length, 1);
  assert.equal(itemAt(deadLetterDocs, 0).guildId, "guild-1");
  assert.equal(itemAt(deadLetterDocs, 0).itemId, "u-1");
});

test("persistGuildCycleState NU scrie dead-letter cand guild-ul nu mai e abonat pe canal (matchedCount 0)", async () => {
  const { GuildModel, GuildDeadLetterModel, writes, deadLetterDocs } = makeModels(0);

  await persistGuildCycleState(GuildDeadLetterModel, "guild-1",
    () => saveDiscountQueue(GuildModel, "guild-1", "chan-2", []), [ENTRY]);

  assert.equal(writes.length, 1, "scrierea principala e incercata");
  assert.equal(deadLetterDocs.length, 0, "fara audit fantoma pentru un ciclu al carui guild a disparut/dezabonat");
});

test("persistGuildCycleState fara dead-letter-e face doar scrierea principala", async () => {
  const { GuildModel, GuildDeadLetterModel, writes, deadLetterDocs } = makeModels(1);

  await persistGuildCycleState(GuildDeadLetterModel, "guild-1",
    () => saveUpdateQueue(GuildModel, "guild-1", "chan-1", { pendingUpdates: {}, lastProcessedGameKey: "cs2" }), []);

  assert.equal(writes.length, 1);
  assert.deepEqual(valueAt(itemAt(writes, 0).update, "$set", "lastProcessedGameKey"), "cs2");
  assert.equal(deadLetterDocs.length, 0);
});
