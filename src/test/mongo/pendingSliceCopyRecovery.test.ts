import test from "node:test";
import assert from "node:assert/strict";

import { createOperationJournalRuntime, decodeSliceUpdate, OPERATION_PAYLOAD_SCHEMA_VERSION } from "../../features/operation-journal/operationJournalRuntime.js";
import { createOperationJournal } from "../../shared/operationJournalEngine.js";
import { fakeJournalModel } from "./operationJournalTestKit.js";
import type { SliceUpdate } from "../../shared/guildSliceWritePlan.js";

function auditQuery(): { sort: () => ReturnType<typeof auditQuery>; skip: () => ReturnType<typeof auditQuery>; limit: () => ReturnType<typeof auditQuery>; lean: () => Promise<[]> } {
  const query = {
    sort: () => query,
    skip: () => query,
    limit: () => query,
    lean: async () => [] as []
  };
  return query;
}

test("o copie ramasa in jurnal de la versiunea anterioara e reluata, cu datele ca date reale", async () => {
  const journal = fakeJournalModel();
  const previousVersion = createOperationJournal<{ "guild-slice-copy": { guildId: string; domain: string; update: string } }>({
    JournalModel: journal,
    logger: () => undefined,
    executors: { "guild-slice-copy": async () => { throw new Error("procesul a cazut inainte de copie"); } },
    schemaVersions: { "guild-slice-copy": OPERATION_PAYLOAD_SCHEMA_VERSION }
  });
  const expiresAt = new Date("2026-08-01T10:00:00.000Z");
  await assert.rejects(previousVersion.runJournaled("guild-slice-copy:moderation:g1:1:1", "guild-slice-copy", {
    guildId: "g1",
    domain: "moderation",
    update: JSON.stringify({ $set: { moderationTimeouts: [{ userId: "u1", expiresAt }] } })
  }));

  const writes: Array<{ filter: Record<string, unknown>; update: SliceUpdate }> = [];
  const recovery = createOperationJournalRuntime({
    OperationJournalModel: journal,
    GuildModel: { updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }) },
    GuildAuditLogModel: { create: async () => undefined, find: () => auditQuery() },
    guildSliceModels: {
      moderation: {
        async updateOne(filter: Record<string, unknown>, update: SliceUpdate) {
          writes.push({ filter, update });
          return { matchedCount: 1, modifiedCount: 1 };
        }
      }
    },
    logger: () => undefined
  });

  const result = await recovery.recoverPending({ olderThanMs: 0, limit: 10 });

  assert.equal(result.recovered, 1);
  assert.deepEqual(writes, [{ filter: { _id: "g1" }, update: { $set: { moderationTimeouts: [{ userId: "u1", expiresAt }] } } }]);
});

test("doar campurile de data cunoscute devin date; un text care seamana cu o data ramane text", () => {
  assert.deepEqual(
    decodeSliceUpdate(JSON.stringify({ $set: { youtubeMessageTemplate: "2026-01-01T00:00:00.000Z" } })),
    { $set: { youtubeMessageTemplate: "2026-01-01T00:00:00.000Z" } }
  );
});
