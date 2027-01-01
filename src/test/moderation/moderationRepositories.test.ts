import test from "node:test";
import assert from "node:assert/strict";

import { cleanupExpiredModeration, saveMute, saveTimeout } from "../../features/moderation/sanctionRepository.js";
import { planSanctionRemovals } from "../../features/moderation/sanctionReconciliationPolicy.js";
import { moderationRecords, warningRecords } from "../../features/moderation/moderationRecords.js";
import { MAX_WARN_HISTORY, addWarning, removeWarning, removeWarningById } from "../../features/moderation/warningRepository.js";
import { itemAt } from "../itemAt.js";

test("addWarning plafoneaza atomic istoricul de warn-uri prin $slice, ca documentul guild-ului sa nu creasca nelimitat (audit 154 #6)", async () => {
  let captured: unknown = null;
  const model = {
    findOne: async () => null,
    updateOne: async () => ({ modifiedCount: 0 }),
    findOneAndUpdate: async (_filter: Record<string, unknown>, update: unknown) => {
      captured = update;
      return { moderationWarnings: [{ warningId: "w", userId: "user-1", username: "u", moderatorId: "m", warnedAt: new Date() }], moderationWarnBanLimit: 0 };
    }
  };
  await addWarning(model, "guild-1", { warningId: "w", userId: "user-1", username: "u", moderatorId: "m", warnedAt: new Date() });
  const json = JSON.stringify(captured);
  assert.match(json, /"\$slice"/, "adaugarea foloseste $slice pentru a plafona array-ul");
  assert.match(json, new RegExp(`-${MAX_WARN_HISTORY}`), "pastreaza ultimele MAX_WARN_HISTORY warn-uri (self-healing si pentru array-urile deja mari)");
  assert.match(json, /"\$concatArrays"/, "noul warn e adaugat inainte de plafonare");
});

type UpdateCall = {
  filter: Record<string, unknown>;
  update: Record<string, unknown> | readonly Record<string, unknown>[];
  options?: Record<string, unknown> | undefined;
};

test("timeout si mute se scriu atomic si se exclud reciproc", async () => {
  const calls: UpdateCall[] = [];
  const model = {
    findOne: async () => null,
    findOneAndUpdate: async () => null,
    updateOne: async (
      filter: Record<string, unknown>,
      update: Record<string, unknown> | readonly Record<string, unknown>[],
      options?: Record<string, unknown>
    ) => {
      calls.push({ filter, update, options });
      return { modifiedCount: 1 };
    }
  };
  const record = {
    userId: "user-1",
    username: "user",
    moderatorId: "admin-1",
    appliedAt: new Date("2026-07-16T12:00:00.000Z"),
    expiresAt: new Date("2026-07-16T13:00:00.000Z")
  };

  await saveTimeout(model, "guild-1", record);
  await saveMute(model, "guild-1", record);

  assert.equal(calls.length, 2);
  assert.equal(Array.isArray(itemAt(calls, 0).update), true);
  assert.deepEqual(itemAt(calls, 0).options, { upsert: true, comment: "repeatable" });
  assert.match(JSON.stringify(itemAt(calls, 0).update), /moderationTimeouts/);
  assert.match(JSON.stringify(itemAt(calls, 0).update), /moderationMutes/);
  assert.match(JSON.stringify(itemAt(calls, 1).update), /moderationMutes/);
  assert.match(JSON.stringify(itemAt(calls, 1).update), /moderationTimeouts/);
});

test("remove-warn elimina un singur avertisment si raporteaza numarul ramas", async () => {
  const model = {
    findOne: async () => null,
    findOneAndUpdate: async () => ({
      moderationWarnings: [
        { userId: "user-1", username: "user", moderatorId: "admin", warnedAt: new Date() },
        { userId: "user-2", username: "other", moderatorId: "admin", warnedAt: new Date() }
      ]
    }),
    updateOne: async () => ({ modifiedCount: 1 })
  };

  const result = await removeWarning(model, "guild-1", "user-1");

  assert.deepEqual(result, { removed: true, remaining: 1 });
});

test("rollback-ul unui warn elimina exact avertismentul creat de operatia esuata", async () => {
  const calls: UpdateCall[] = [];
  const model = {
    findOne: async () => null,
    findOneAndUpdate: async (
      filter: Record<string, unknown>,
      update: Record<string, unknown> | readonly Record<string, unknown>[],
      options?: Record<string, unknown>
    ) => {
      calls.push({ filter, update, options });
      return { moderationWarnings: [] };
    },
    updateOne: async () => ({ modifiedCount: 1 })
  };

  const removed = await removeWarningById(model, "guild-1", "warning-2");

  assert.equal(removed, true);
  assert.deepEqual(itemAt(calls, 0).filter, { _id: "guild-1", "moderationWarnings.warningId": "warning-2" });
  assert.deepEqual(itemAt(calls, 0).update, { $pull: { moderationWarnings: { warningId: "warning-2" } } });
  assert.deepEqual(itemAt(calls, 0).options, { returnDocument: "after" });
});

test("cleanup-ul global sterge timeout-urile si mute-urile expirate", async () => {
  const calls: UpdateCall[] = [];
  const model = {
    findOne: async () => null,
    findOneAndUpdate: async () => null,
    updateOne: async () => ({ modifiedCount: 1 }),
    updateMany: async (
      filter: Record<string, unknown>,
      update: Record<string, unknown> | readonly Record<string, unknown>[]
    ) => {
      calls.push({ filter, update });
      return { modifiedCount: 2 };
    }
  };
  const now = new Date("2026-07-16T12:00:00.000Z");

  await cleanupExpiredModeration(model, now);

  assert.equal(calls.length, 1);
  assert.match(JSON.stringify(itemAt(calls, 0).filter), /moderationTimeouts/);
  assert.match(JSON.stringify(itemAt(calls, 0).filter), /moderationMutes/);
  assert.match(JSON.stringify(itemAt(calls, 0).update), /\$pull/);
});

test("reconcilierea scoate sanctiunile pe care Discord nu le mai are active si pastreaza restul", () => {
  const record = (userId: string, appliedAt = 0) => ({ userId, username: "u", moderatorId: "m", appliedAt: new Date(appliedAt) });
  assert.deepEqual(
    planSanctionRemovals([record("activ"), record("ridicat"), record("ambele", 5)], [record("expirat"), record("plecat"), record("ambele", 9)], new Set(["activ", "ambele"]), new Set(["activ", "ridicat", "expirat", "ambele"])),
    { timeoutUserIds: ["ridicat", "ambele"], muteUserIds: ["expirat"] },
    "cand exista si timeout, si mute, ramane cea mai recenta; membrul absent isi pastreaza inregistrarea"
  );
  assert.deepEqual(planSanctionRemovals([], [], new Set(["x"]), new Set(["x"])), { timeoutUserIds: [], muteUserIds: [] });
});

test("inregistrarile din Mongo sunt validate, nu presupuse", () => {
  const appliedAt = new Date("2026-07-16T12:00:00.000Z");
  assert.deepEqual(moderationRecords([{ userId: "u1", username: 7, moderatorId: "m", appliedAt: appliedAt.toISOString(), expiresAt: "nu e data" }, { username: "fara id" }, null]), [
    { userId: "u1", username: "", moderatorId: "m", appliedAt, expiresAt: null }
  ]);
  assert.deepEqual(warningRecords([{ userId: "u1", username: "u", moderatorId: "m", warnedAt: appliedAt, warningId: "w" }, { userId: 3 }]), [
    { warningId: "w", userId: "u1", username: "u", moderatorId: "m", warnedAt: appliedAt }
  ]);
  assert.deepEqual(warningRecords("stricat"), []);
});

test("cleanupExpiredModeration filtreaza cu _id.$in ca post-updateMany sa invalideze cache-ul guild", async () => {
  const updates: Array<Record<string, unknown>> = [];
  await cleanupExpiredModeration({
    find: () => ({ lean: async () => [{ _id: "g1" }, { _id: "g2" }] }),
    findOne: async () => null,
    findOneAndUpdate: async () => null,
    updateOne: async () => ({ matchedCount: 0, modifiedCount: 0 }),
    updateMany: async filter => {
      updates.push(filter);
      return { matchedCount: 2, modifiedCount: 2 };
    }
  }, new Date("2026-07-01T00:00:00Z"));
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0]?._id, { $in: ["g1", "g2"] });
});
