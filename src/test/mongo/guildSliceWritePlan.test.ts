import test from "node:test";
import assert from "node:assert/strict";

import { combineWriteCounts } from "../../shared/persistenceOutcome.js";
import { planGuildWrite, UnroutableSliceWriteError } from "../../shared/guildSliceWritePlan.js";
import { runPlannedUpdates } from "../../shared/guildDomainSliceStore.js";
import { routeGuildSliceWrites } from "../../infra/mongo/sliceRoutedGuildModel.js";
import { MODERATION_FIELDS } from "../../shared/guildModerationFields.js";
import { SECURITY_FIELDS } from "../../shared/guildSecurityFields.js";
import { valueAt } from "../recordedValuePath.js";
import type { GuildSliceModel } from "../../shared/guildDomainSliceStore.js";
import type { WriteCounts } from "../../shared/persistenceOutcome.js";

const SLICES = [
  { domain: "moderation", fields: MODERATION_FIELDS },
  { domain: "security", fields: SECURITY_FIELDS }
];

test("o scriere care nu atinge nicio felie nu produce plan", () => {
  assert.equal(planGuildWrite(SLICES, { _id: "g" }, { $set: { timezone: "UTC" } }), null);
  assert.equal(planGuildWrite(SLICES, { subscribed: true }, { $set: { timezone: "UTC" } }), null);
});

test("conditia pe campurile feliei ajunge in filtrul colectiei dedicate, fara upsert implicit", () => {
  const plan = planGuildWrite(
    SLICES,
    { _id: "g", "moderationWarnings.warningId": "w1" },
    { $pull: { moderationWarnings: { warningId: "w1" } } }
  );
  assert.deepEqual(plan, [{
    domain: "moderation",
    filter: { _id: "g", "moderationWarnings.warningId": "w1" },
    update: { $pull: { moderationWarnings: { warningId: "w1" } } },
    options: { upsert: false }
  }]);
});

test("o scriere conditionata care nu poate fi respectata atomic e refuzata explicit", () => {
  assert.throws(
    () => planGuildWrite(SLICES, { _id: "g", timezone: "UTC" }, { $set: { newAccountAlertChannelId: "canal-5" } }),
    UnroutableSliceWriteError,
    "conditia e in documentul Guild, scrierea in guildSecurity"
  );
  assert.throws(
    () => planGuildWrite(SLICES, { _id: "g", newAccountAlertChannelId: "canal-5" }, { $set: { timezone: "UTC" } }),
    UnroutableSliceWriteError,
    "conditia e in guildSecurity, scrierea in documentul Guild"
  );
  assert.throws(
    () => planGuildWrite(SLICES, { _id: "g", newAccountAlertChannelId: "canal-5" }, { $set: { newAccountAlertChannelId: "canal-6", moderationWarnBanLimit: 2 } }),
    UnroutableSliceWriteError,
    "doua colectii nu pot fi comparate si scrise atomic"
  );
  assert.throws(
    () => planGuildWrite(SLICES, { _id: "g", $or: [{ newAccountAlertChannelId: "canal-5" }, { timezone: "UTC" }] }, { $set: { newAccountAlertChannelId: "canal-6" } }),
    UnroutableSliceWriteError,
    "conditiile din $or se verifica si ele"
  );
});

test("o scriere de felie fara guild identificat e refuzata, nu trimisa in documentul vechi", () => {
  assert.throws(() => planGuildWrite(SLICES, { subscribed: true }, { $set: { newAccountAlertChannelId: "canal-5" } }), UnroutableSliceWriteError);
});

test("un pipeline care amesteca domenii e refuzat, iar unul pur merge direct in colectia lui", () => {
  assert.throws(
    () => planGuildWrite(SLICES, { _id: "g" }, [{ $set: { newAccountAlertChannelId: "canal-5", timezone: "UTC" } }]),
    UnroutableSliceWriteError
  );
  const pure = planGuildWrite(SLICES, { _id: "g" }, [{ $set: { lockedChannelIds: [] } }], { upsert: true });
  assert.deepEqual(pure?.map(write => [write.domain, write.options]), [["security", { upsert: true }]]);
});

test("o scriere mixta se imparte pe toate domeniile si pastreaza sesiunea tranzactiei pe fiecare", () => {
  const session = { endSession: () => undefined };
  const plan = planGuildWrite(
    SLICES,
    { _id: "g" },
    { $set: { moderationWarnBanLimit: 2, newAccountAlertChannelId: "canal-5", timezone: "UTC" }, $unset: { warningChannelId: "" } },
    { upsert: true, session }
  );
  assert.deepEqual(plan?.map(write => [write.domain, write.update]), [
    ["moderation", { $set: { moderationWarnBanLimit: 2 } }],
    ["security", { $set: { newAccountAlertChannelId: "canal-5" }, $unset: { warningChannelId: "" } }],
    [null, { $set: { timezone: "UTC" } }]
  ]);
  assert.ok(plan?.every(write => write.options?.session === session), "o scriere in afara sesiunii ar supravietui unui rollback");
});

test("o stergere sau o cale pozitionala nu creeaza un document dedicat gol", () => {
  const upsertOf = (update: Record<string, unknown>) => planGuildWrite(SLICES, { _id: "g" }, update)?.[0]?.options?.upsert;
  assert.equal(upsertOf({ $pull: { moderationMutes: { userId: "u" } } }), false);
  assert.equal(upsertOf({ $set: { "botObservations.$[entry].lastActivityAt": 1 } }), false);
  assert.equal(upsertOf({ $set: { newAccountAlertChannelId: "canal-1" } }), true);
});

test("rezultatul combinat spune ce s-a intamplat, nu un succes inventat", () => {
  assert.deepEqual(
    combineWriteCounts([{ matchedCount: 1, modifiedCount: 0 }, { matchedCount: 0, modifiedCount: 0 }]),
    { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 }
  );
  assert.deepEqual(
    combineWriteCounts([{ matchedCount: 0, upsertedCount: 1 }, { matchedCount: 1, modifiedCount: 1 }]),
    { matchedCount: 1, modifiedCount: 1, upsertedCount: 1 }
  );
});

test("esecul unei colectii opreste planul si se propaga", async () => {
  const reached: Array<string | null> = [];
  const plan = planGuildWrite(SLICES, { _id: "g" }, { $set: { moderationWarnBanLimit: 2, timezone: "UTC" } });
  assert.ok(plan);
  await assert.rejects(runPlannedUpdates(plan, domain => ({
    updateOne: async (): Promise<WriteCounts> => {
      reached.push(domain);
      throw new Error("colectia dedicata a picat");
    }
  })), /a picat/);
  assert.deepEqual(reached, ["moderation"]);
});

test("modelul rutat lasa neatinse restul metodelor si scrierile obisnuite", async () => {
  const calls: string[] = [];
  const base = (name: string): GuildSliceModel => ({
    findOne: () => { calls.push(`${name}.findOne`); return null; },
    findOneAndUpdate: async () => { calls.push(`${name}.findOneAndUpdate`); return { _id: "g" }; },
    updateOne: async () => { calls.push(`${name}.updateOne`); return { matchedCount: 1 }; }
  });
  const routed = routeGuildSliceWrites({ ...base("guild"), countDocuments: async (_filter: Record<string, unknown>) => 7 }, [
    { domain: "security", fields: SECURITY_FIELDS, model: base("security") }
  ], {});

  assert.equal(await routed.countDocuments({ _id: "g" }), 7);
  await routed.updateOne({ _id: "g" }, { $set: { timezone: "UTC" } });
  await routed.updateOne({ _id: "g" }, { $set: { newAccountAlertChannelId: "canal-5" } });
  routed.findOne({ _id: "g" });
  routed.findOne({ _id: "g", "botObservations.botId": "b" });
  const updated = routed.findOneAndUpdate({ _id: "g" }, { $set: { newAccountAlertChannelId: "canal-6" } });
  assert.equal(typeof valueAt(updated, "lean"), "function", "apelantii care cheama .lean() continua sa functioneze");
  await updated;

  assert.deepEqual(calls, ["guild.updateOne", "security.updateOne", "guild.findOne", "security.findOne", "security.findOneAndUpdate"]);
});

test("numararea si existenta se verifica in colectia care detine campurile din conditie", async () => {
  const calls: string[] = [];
  const base = (name: string) => ({
    findOne: () => null,
    findOneAndUpdate: async () => null,
    updateOne: async () => ({ matchedCount: 0 }),
    countDocuments: async (_filter: Record<string, unknown>) => { calls.push(`${name}.countDocuments`); return 1; },
    exists: async (_filter: Record<string, unknown>) => { calls.push(`${name}.exists`); return null; }
  });
  const routed = routeGuildSliceWrites(base("guild"), [
    { domain: "security", fields: SECURITY_FIELDS, model: base("security") }
  ], {});

  await routed.countDocuments({ _id: "g", $or: [{ newAccountAlertChannelId: "canal-5" }, { "botObservations.botId": "b" }] });
  await routed.exists({ _id: "g", newAccountAlertChannelId: "canal-5" });
  await routed.countDocuments({ _id: "g", subscribed: true });
  await routed.exists({ _id: "g", subscribed: true });
  assert.deepEqual(calls, ["security.countDocuments", "security.exists", "guild.countDocuments", "guild.exists"]);

  await assert.rejects(routed.countDocuments({ _id: "g", newAccountAlertChannelId: "canal-5", subscribed: true }), /campuri din alta colectie/);
  assert.equal(calls.length, 4, "o conditie peste doua colectii nu primeste un raspuns partial");
});

test("sliceRoutedGuildModel.findOne arunca UnroutableSliceWriteError pe filtre cross-slice", () => {
  const stub = {
    findOne: async () => null,
    findOneAndUpdate: async () => null,
    updateOne: async () => ({ matchedCount: 0, modifiedCount: 0 })
  };
  const routed = routeGuildSliceWrites(
    stub,
    [{ domain: "security", fields: ["threatProtectionEnabled"], model: stub }],
    {}
  );
  assert.throws(
    () => routed.findOne({ threatProtectionEnabled: true, subscribed: true }),
    UnroutableSliceWriteError
  );
});
