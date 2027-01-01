import test from "node:test";
import assert from "node:assert/strict";

import { createModerationLifecycleRuntime } from "../../features/moderation/moderationLifecycleRuntime.js";
import { itemAt } from "../itemAt.js";

test("lifecycle-ul curata doar sanctiunile expirate", async () => {
  const calls: Array<{ kind: string; filter: Record<string, unknown>; update: Record<string, unknown> | readonly Record<string, unknown>[] }> = [];
  const runtime = createModerationLifecycleRuntime({
    findOne: async () => null,
    findOneAndUpdate: async () => null,
    updateOne: async (filter, update) => {
      calls.push({ kind: "one", filter, update });
      return { modifiedCount: 1 };
    },
    updateMany: async (filter, update) => {
      calls.push({ kind: "many", filter, update });
      return { modifiedCount: 1 };
    }
  }, () => undefined);

  await runtime.cleanupExpired();

  assert.equal(itemAt(calls, 0).kind, "many");
  assert.match(JSON.stringify(itemAt(calls, 0).update), /expiresAt/);
  assert.equal(calls.length, 1);
});

test("reconcilierea pastreaza sanctiunea Discord activa, elimina stale si rezolva dublura dupa cea mai recenta", async () => {
  const now = Date.now();
  const writes: Array<Record<string, unknown> | readonly Record<string, unknown>[]> = [];
  const timeoutOld = { userId: "both", username: "both", moderatorId: "m", appliedAt: new Date(now - 20_000), expiresAt: new Date(now + 60_000) };
  const muteNew = { ...timeoutOld, appliedAt: new Date(now - 10_000) };
  const runtime = createModerationLifecycleRuntime({
    findOne: async () => ({
      moderationTimeouts: [timeoutOld, { ...timeoutOld, userId: "stale" }, { ...timeoutOld, userId: "valid" }],
      moderationMutes: [muteNew]
    }),
    findOneAndUpdate: async () => null,
    updateOne: async (_filter, update) => { writes.push(update); return { modifiedCount: 1 }; }
  }, () => undefined);
  const members = [
    { id: "both", communicationDisabledUntil: new Date(now + 60_000) },
    { id: "valid", communicationDisabledUntil: new Date(now + 60_000) },
    { id: "stale", communicationDisabledUntil: null },
    { id: "discord-only", communicationDisabledUntil: new Date(now + 60_000) }
  ];

  const removed = await runtime.reconcileClient({
    guilds: { cache: { values: () => [{ id: "guild-1", members: { fetch: async () => ({ values: () => members.values() }) } }].values() } }
  });

  assert.equal(removed, 2);
  const serialized = JSON.stringify(writes);
  assert.match(serialized, /stale/);
  assert.match(serialized, /both/);
  assert.doesNotMatch(serialized, /discord-only/);
});

test("reconcilierea continua cu celelalte servere daca fetch-ul unui guild esueaza", async () => {
  const warnings: object[] = [];
  const writes: Array<Record<string, unknown> | readonly Record<string, unknown>[]> = [];
  const runtime = createModerationLifecycleRuntime({
    findOne: async ({ _id }) => _id === "good" ? ({ moderationTimeouts: [{ userId: "stale", username: "u", moderatorId: "m", appliedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) }] }) : null,
    findOneAndUpdate: async () => null,
    updateOne: async (_filter, update) => { writes.push(update); return { modifiedCount: 1 }; }
  }, (_level, _context, _message, meta) => { if (meta) warnings.push(meta); });
  const guilds = [
    { id: "bad", members: { fetch: async () => { throw new Error("missing members intent"); } } },
    { id: "good", members: { fetch: async () => ({ values: () => [{ id: "stale", communicationDisabledUntil: null }].values() }) } }
  ];

  await runtime.reconcileClient({ guilds: { cache: { values: () => guilds.values() } } });

  assert.equal(warnings.length, 1);
  assert.match(JSON.stringify(writes), /stale/);
});

test("un membru sanctionat care paraseste serverul ramane in evidenta, fiindca timeout-ul Discord il asteapta la revenire", async () => {
  const writes: unknown[] = [];
  const active = { userId: "plecat", username: "u", moderatorId: "m", appliedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) };
  const runtime = createModerationLifecycleRuntime({
    findOne: async () => ({ moderationTimeouts: [active], moderationMutes: [] }),
    findOneAndUpdate: async () => null,
    updateOne: async (_filter, update) => { writes.push(update); return { modifiedCount: 1 }; }
  }, () => undefined);
  const guild = { id: "guild-1", members: { fetch: async () => ({ values: () => [{ id: "altcineva", communicationDisabledUntil: null }].values() }) } };

  assert.equal(await runtime.reconcileClient({ guilds: { cache: { values: () => [guild].values() } } }), 0);
  assert.doesNotMatch(JSON.stringify(writes), /plecat/, "/timeout remove trebuie sa il gaseasca dupa ce revine");
});

test("un timeout dat in timpul reconcilierii ramane in evidenta", async () => {
  const record = { userId: "nou", username: "nou", moderatorId: "m", appliedAt: new Date(), expiresAt: new Date(Date.now() + 60_000) };
  const saved: object[] = [];
  const writes: unknown[] = [];
  const runtime = createModerationLifecycleRuntime({
    findOne: async () => ({ moderationTimeouts: [...saved] }),
    findOneAndUpdate: async () => null,
    updateOne: async (_filter, update) => { if (JSON.stringify(update).includes('"nou"')) writes.push(update); return { modifiedCount: 1 }; }
  }, () => undefined);
  const fetchMembers = async () => {
    saved.push(record);
    return { values: () => [{ id: "nou", communicationDisabledUntil: null }].values() };
  };

  await runtime.reconcileClient({ guilds: { cache: { values: () => [{ id: "g1", members: { fetch: fetchMembers } }].values() } } });

  assert.deepEqual(writes, []);
});
